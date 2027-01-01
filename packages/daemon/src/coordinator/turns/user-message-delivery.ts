import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import type { TransportKind } from '@cowoo/shared'
import { cleanOrphanThreadAttachments } from '../../chat/messages/thread-attachment-orphans.js'
import { publishUserMessage } from '../../chat/messages/record-user-message.js'
import type { ActiveAgentTurns } from './active-agent-turns.js'
import { PendingAgentMessageSteering } from './pending-agent-message-steering.js'
import { prepareUserTurn } from './prepare-user-turn.js'
import { resolveThreadAndProjectFromRepo } from './thread-runner-hosts.js'
import { steerQueuedTurn, settleUserDelivery } from './steer-queued-turn.js'
import type { ThreadTurnQueue, InternalQueuedTurn } from './thread-turn-queue.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'

export class UserMessageDelivery {
  private readonly agentMessageSteering: PendingAgentMessageSteering

  constructor(
    private readonly deps: ThreadTurnRunnerDeps,
    private readonly activeTurns: ActiveAgentTurns,
    private readonly turnQueue: ThreadTurnQueue,
    private readonly adapters: Record<TransportKind, AgentEngineAdapter>,
    private readonly startQueuedTurn: (item: InternalQueuedTurn) => void
  ) {
    this.agentMessageSteering = new PendingAgentMessageSteering(deps, activeTurns, adapters)
  }

  steerPendingAgentMessages(threadId: string, agentId?: string): Promise<void> {
    return this.agentMessageSteering.steerPending(threadId, agentId)
  }

  prepareQueuedTurn(item: InternalQueuedTurn) {
    const { project, thread } = resolveThreadAndProjectFromRepo(this.deps, item.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    const agent = teammates.find(({ id }) => id === item.targetAgentId)
    if (!agent) {
      if (item.published) settleUserDelivery(this.deps, item.id, 'cancelled')
      return null
    }
    if (item.published) settleUserDelivery(this.deps, item.id, null)
    const published = item.published
      ? { triggerMessageId: item.id, appendThreadTitlePrompt: false }
      : publishUserMessage(this.deps, item, item.id)
    return prepareUserTurn(
      this.deps.paths,
      { project, thread, teammates, agent },
      { ...item, ...published },
      Date.now()
    )
  }

  removeQueuedTurn(threadId: string, queueId: string): boolean {
    if (this.turnQueue.get(threadId, queueId)?.published || this.activeTurns.isSteering(queueId))
      return false
    const removed = this.turnQueue.remove(threadId, queueId)
    if (!removed) return false
    this.broadcastQueue(threadId)
    this.cleanQueuedAttachments(threadId, removed)
    return true
  }

  steerQueuedTurn(threadId: string, queueId: string): Promise<{ steered: boolean }> {
    if (this.turnQueue.get(threadId, queueId)?.published) return Promise.resolve({ steered: false })
    return this.deliverQueuedTurn(threadId, queueId)
  }

  async steerPending(threadId: string, agentId: string) {
    const active = this.activeTurns.findForAgent(threadId, agentId)
    if (
      !active?.engineStarted ||
      active.steering ||
      active.origin ||
      active.controller.signal.aborted
    )
      return
    while (
      this.activeTurns.get(active.snapshot.id) === active &&
      active.snapshot.status === 'streaming' &&
      !active.steering
    ) {
      const item = this.turnQueue.list(threadId).find((entry) => entry.targetAgentId === agentId)
      if (!item?.published) break
      try {
        await this.deliverQueuedTurn(threadId, item.id)
      } catch {
        // Preparation failed before delivery. Keep the item for normal dispatch.
        break
      }
      if (this.turnQueue.get(threadId, item.id)) break
    }
    await this.agentMessageSteering.steerPending(threadId, agentId)
  }

  private deliverQueuedTurn(threadId: string, queueId: string) {
    return steerQueuedTurn({
      threadId,
      queueId,
      deps: this.deps,
      queue: this.turnQueue,
      adapters: this.adapters,
      findActiveTurn: (agentId) => this.activeTurns.findForAgent(threadId, agentId),
      startQueuedTurn: (item) => this.startQueuedTurn(item),
      onQueueChanged: () => this.broadcastQueue(threadId)
    })
  }

  clear(threadId: string) {
    const cleared = this.turnQueue.clearThread(threadId)
    this.broadcastQueue(threadId)
    for (const item of cleared) {
      if (item.published)
        settleUserDelivery(
          this.deps,
          item.id,
          this.activeTurns.isSteering(item.id) ? 'uncertain' : 'cancelled'
        )
      else this.cleanQueuedAttachments(threadId, item)
    }
  }
  cancelPending(threadId: string, agentId: string) {
    for (const item of this.turnQueue.list(threadId)) {
      if (item.targetAgentId === agentId && item.published) {
        this.turnQueue.remove(threadId, item.id)
        settleUserDelivery(this.deps, item.id, 'cancelled')
      }
    }
    this.broadcastQueue(threadId)
  }
  private cleanQueuedAttachments(threadId: string, item: InternalQueuedTurn): void {
    cleanOrphanThreadAttachments(
      this.deps.paths,
      this.deps.db,
      threadId,
      item.attachments ?? [],
      this.turnQueue.list(threadId)
    )
  }

  broadcastQueue(threadId: string): void {
    this.deps.broadcast({
      kind: 'thread_queue_updated',
      threadId,
      queue: this.turnQueue.list(threadId)
    })
  }
}
