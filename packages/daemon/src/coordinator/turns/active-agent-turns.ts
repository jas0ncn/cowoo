import type { AgentTurnInput } from '@cowoo/agent-engine'
import type { Message, MessageOrigin, TransportKind, WorkingAgentItem } from '@cowoo/shared'

export interface ActiveTurnRecord {
  readonly threadId: string
  readonly agentId: string
  readonly agentName: string
  readonly origin?: MessageOrigin
  readonly triggerMessageId?: string
  readonly transport: TransportKind
  engineStarted: boolean
  input?: AgentTurnInput
  steering?: { queueId: string; done: Promise<void> }
  readonly controller: AbortController
  snapshot: Message
  steered: boolean
}

export class ActiveAgentTurns extends Map<string, ActiveTurnRecord> {
  private readonly tasks = new Set<Promise<void>>()
  stopping = false

  track(task: Promise<void>): void {
    this.tasks.add(task)
    void task.then(
      () => this.tasks.delete(task),
      () => this.tasks.delete(task)
    )
  }

  findForAgent(threadId: string, agentId: string): ActiveTurnRecord | null {
    for (const turn of this.values()) {
      if (turn.threadId === threadId && turn.agentId === agentId) return turn
    }
    return null
  }

  isSteering(queueId: string): boolean {
    for (const turn of this.values()) {
      if (turn.steering?.queueId === queueId) return true
    }
    return false
  }

  listWorkingAgents(threadId: string, callerAgentId: string): WorkingAgentItem[] {
    const working: WorkingAgentItem[] = []
    for (const turn of this.values()) {
      if (
        turn.threadId !== threadId ||
        turn.agentId === callerAgentId ||
        !turn.engineStarted ||
        turn.controller.signal.aborted ||
        turn.snapshot.status !== 'streaming' ||
        !turn.triggerMessageId
      )
        continue

      working.push({
        kind: 'agent_working',
        agent_id: turn.agentId,
        agent_name: turn.agentName,
        trigger_message_id: turn.triggerMessageId
      })
    }
    return working
  }

  async stop(): Promise<void> {
    this.stopping = true
    for (const turn of this.values()) turn.controller.abort(new Error('Daemon shutting down'))
    await Promise.allSettled(this.tasks)
  }
}

export function abortActiveTurn(entry: ActiveTurnRecord | undefined, threadId: string): boolean {
  if (!entry || entry.threadId !== threadId || entry.controller.signal.aborted) return false
  entry.steered = false
  entry.controller.abort(new Error('Aborted by user'))
  return true
}
