import { ThreadEngineSessions } from './thread-engine-sessions.js'
import type { AgentTurnInput } from '@cowoo/agent-engine'
import {
  diagnosticErrorCode,
  type Message,
  type MessageOrigin,
  type TransportKind,
  type WorkingAgentItem
} from '@cowoo/shared'
import type { DaemonLogWriter } from '../../server/daemon-log.js'

export type TurnCommunicationTool = 'send_message' | 'send_to_peer' | 'close_discussion'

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
  readonly communicationTools: Set<TurnCommunicationTool>
  readonly steeredMessageIds: Set<string>
  readonly controller: AbortController
  snapshot: Message
  steered: boolean
}

export function recordSteeredMessage(active: ActiveTurnRecord, messageId: string): Message {
  active.steeredMessageIds.add(messageId)
  active.snapshot = {
    ...active.snapshot,
    steeredMessageIds: [...active.steeredMessageIds]
  }
  return active.snapshot
}

export class ActiveAgentTurns extends Map<string, ActiveTurnRecord> {
  readonly sessions = new ThreadEngineSessions()
  private readonly tasks = new Set<Promise<void>>()
  stopping = false

  track(task: Promise<void>, messageId: string, log?: DaemonLogWriter): void {
    this.tasks.add(task)
    void task.then(
      () => this.tasks.delete(task),
      (error) => {
        this.tasks.delete(task)
        log?.({ event: 'turn_settlement_failed', messageId, code: diagnosticErrorCode(error) })
      }
    )
  }

  findForAgent(threadId: string, agentId: string): ActiveTurnRecord | null {
    for (const turn of this.values()) {
      if (turn.threadId === threadId && turn.agentId === agentId) return turn
    }
    return null
  }

  findLiveTurn(threadId: string, agentId: string, messageId: string): ActiveTurnRecord | undefined {
    const active = this.get(messageId)
    // A retained turn may already be waiting for its final database write.
    if (
      active &&
      active.threadId === threadId &&
      active.agentId === agentId &&
      !active.controller.signal.aborted &&
      active.snapshot.status === 'streaming'
    ) {
      return active
    }
  }

  isSteering(queueId: string): boolean {
    for (const turn of this.values()) {
      if (turn.steering?.queueId === queueId) return true
    }
    return false
  }

  recordCommunication(
    caller: { threadId: string; agentId: string; sourceMessageId: string },
    tool: TurnCommunicationTool
  ): void {
    const turn = this.get(caller.sourceMessageId)
    if (turn?.threadId !== caller.threadId || turn.agentId !== caller.agentId) return
    turn.communicationTools.add(tool)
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
    await this.sessions.clear()
  }
}

export function abortActiveTurn(entry: ActiveTurnRecord | undefined, threadId: string): boolean {
  if (!entry || entry.threadId !== threadId || entry.controller.signal.aborted) return false
  entry.steered = false
  entry.controller.abort(new Error('Aborted by user'))
  return true
}
