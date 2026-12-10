import { compactHistoricalTurnSteps } from '../../db/migrate-thread-conversation.js'
import { createThreadEngineAdapters, type ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
export type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import { prepareResumeRetry } from './session-resume-retry.js'
import {
  isThreadArchived,
  type HandoffEvent,
  type InteractionResponseInput,
  type Message,
  type PendingInteraction,
  type Project,
  type QueuedTurnItem,
  type SendMessageInput,
  type Thread,
  type ThreadStatus,
  type TransportKind
} from '@cowoo/shared'
import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import { cleanOrphanThreadAttachments } from '../../chat/messages/thread-attachment-orphans.js'
import {
  abortActiveTurn,
  ActiveAgentTurns,
  runStreamingAgentTurn,
  type ActiveTurnRecord
} from './agent-turn-executor.js'
import { listThreadHandoffs } from '../handoffs/handoff-dispatcher.js'
import {
  approvePendingHandoff,
  cancelPendingHandoff,
  drainNextThreadHandoff,
  type HandoffCoordinatorHost
} from '../handoffs/thread-handoff-coordinator.js'
import {
  PendingInteractionRegistry,
  type LocalApprovalRequest
} from './pending-interaction-registry.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb,
  reconcileOrphanedStreamingMessages
} from '../../chat/messages/thread-message-store.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import { ThreadTurnQueue, type InternalQueuedTurn } from './thread-turn-queue.js'
import { prepareUserTurn } from './prepare-user-turn.js'
import { publishUserMessage, recordUserMessage } from '../../chat/messages/record-user-message.js'

export class ThreadTurnRunner {
  private readonly adapters: Record<TransportKind, AgentEngineAdapter>
  private readonly activeTurns = new ActiveAgentTurns()
  private readonly interactionRegistry = new PendingInteractionRegistry()
  private readonly turnQueue = new ThreadTurnQueue()

  constructor(private readonly deps: ThreadTurnRunnerDeps) {
    this.adapters = createThreadEngineAdapters(deps)
    reconcileOrphanedStreamingMessages(deps.db)
  }

  listThreadMessages(threadId: string, limit?: number): Message[] {
    return listThreadMessagesFromDb(this.deps.db, threadId, limit)
  }

  listThreadHandoffs(threadId: string): HandoffEvent[] {
    return listThreadHandoffs(this.deps.db, threadId)
  }

  listThreadInteractions(threadId: string): PendingInteraction[] {
    return this.interactionRegistry.listForThread(threadId)
  }

  getInteractionThreadId(requestId: string): string | null {
    return this.interactionRegistry.peekThreadId(requestId)
  }

  listThreadQueue(threadId: string): QueuedTurnItem[] {
    return this.turnQueue.list(threadId)
  }

  removeQueuedTurn(threadId: string, queueId: string): boolean {
    const removed = this.turnQueue.remove(threadId, queueId)
    if (!removed) return false
    this.broadcastQueue(threadId)
    if (!removed.alreadyRecordedUserMessage) {
      cleanOrphanThreadAttachments(
        this.deps.paths,
        this.deps.db,
        threadId,
        removed.attachments ?? [],
        this.turnQueue.list(threadId)
      )
    }
    return true
  }

  async steerQueuedTurn(threadId: string, queueId: string): Promise<{ steered: boolean }> {
    const item = this.turnQueue.get(threadId, queueId)
    if (!item) throw new Error(`Queued message not found: ${queueId}`)

    const active = this.findActiveAgentTurn(threadId, item.targetAgentId)
    if (!active) {
      // Promote without orphan cleanup — attachments are about to be recorded/used.
      this.turnQueue.remove(threadId, queueId)
      this.broadcastQueue(threadId)
      this.startQueuedTurn(item)
      return { steered: true }
    }

    // Resume in a new turn so replies to the queued message have their own message row.
    this.turnQueue.promoteToFrontForAgent(threadId, queueId)
    active.steered = true
    active.controller.abort(new Error('Steered by user'))
    return { steered: true }
  }

  abortTurn(threadId: string, messageId: string): boolean {
    return abortActiveTurn(this.activeTurns.get(messageId), threadId)
  }

  abortThread(threadId: string): boolean {
    const cleared = this.turnQueue.clearThread(threadId)
    this.broadcastQueue(threadId)
    for (const item of cleared) {
      if (!item.alreadyRecordedUserMessage) {
        cleanOrphanThreadAttachments(
          this.deps.paths,
          this.deps.db,
          threadId,
          item.attachments ?? [],
          this.turnQueue.list(threadId)
        )
      }
    }
    let aborted = false
    for (const id of this.activeTurns.keys()) aborted = this.abortTurn(threadId, id) || aborted
    return aborted
  }

  requestLocalApproval(params: LocalApprovalRequest) {
    return this.interactionRegistry.requestLocalApproval(params, (interaction) =>
      this.deps.broadcast({ kind: 'interaction_requested', interaction })
    )
  }

  async respondToInteraction(requestId: string, response: InteractionResponseInput): Promise<void> {
    const entry = this.interactionRegistry.take(requestId)
    if (!entry) throw new Error(`Interaction request not found or already resolved: ${requestId}`)
    this.deps.broadcast({
      kind: 'interaction_resolved',
      threadId: entry.interaction.threadId,
      requestId
    })
    if (this.interactionRegistry.resolveLocal(requestId, response)) return
    await this.adapters[entry.transport].respondInteraction(requestId, response)
  }

  private broadcastQueue(threadId: string): void {
    this.deps.broadcast({
      kind: 'thread_queue_updated',
      threadId,
      queue: this.turnQueue.list(threadId)
    })
  }

  private findActiveAgentTurn(threadId: string, agentId: string): ActiveTurnRecord | null {
    for (const entry of this.activeTurns.values()) {
      if (entry.threadId === threadId && entry.agentId === agentId) return entry
    }
    return null
  }

  hasActiveTurnsInThread(threadId: string): boolean {
    return [...this.activeTurns.values()].some((entry) => entry.threadId === threadId)
  }

  private setThreadStatus(threadId: string, status: ThreadStatus): void {
    this.deps.repository.updateThreadStatus(threadId, status)
    const meta = this.deps.repository.getThreadRoutingMeta(threadId)
    this.deps.broadcast({
      kind: 'thread_status_changed',
      threadId,
      status,
      ...(meta ? { projectId: meta.projectId } : {}),
      ...(meta?.directAgentId ? { directAgentId: meta.directAgentId } : {})
    })
  }

  private resolveThreadAndProject(threadId: string): { thread: Thread; project: Project } {
    const thread = this.deps.repository.getThreadById(threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    const project = this.deps.repository.getProjectById(thread.projectId)
    if (!project) throw new Error(`Project not found: ${thread.projectId}`)
    return { thread, project }
  }

  private startQueuedTurn(item: InternalQueuedTurn): void {
    const { project, thread } = this.resolveThreadAndProject(item.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    const agent = teammates.find(({ id }) => id === item.targetAgentId)
    if (!agent) return

    const now = Date.now()
    let triggerMessageId = item.triggerMessageId
    if (!item.alreadyRecordedUserMessage) {
      const message = createUserMessage(
        thread.id,
        agent.id,
        item.content,
        now,
        item.attachments,
        item.diffReferences
      )
      publishUserMessage(this.deps, message)
      triggerMessageId = message.id
    }

    this.startStreamingAgentMessage(
      prepareUserTurn(
        this.deps.paths,
        { project, thread, teammates, agent },
        { ...item, triggerMessageId },
        now + 1
      )
    )
  }

  sendUserMessage(input: SendMessageInput & { threadId: string }): {
    readonly userMessage: Message | null
    readonly agentMessage: Message | null
    readonly agentMessages: Message[]
    readonly queuedItems: QueuedTurnItem[]
  } {
    const { project, thread } = this.resolveThreadAndProject(input.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    const { userMessage, agent, turn } = recordUserMessage(this.deps, thread, teammates, input)

    if (this.findActiveAgentTurn(thread.id, agent.id)) {
      const queued = this.turnQueue.enqueue(turn)
      this.broadcastQueue(thread.id)
      return { userMessage, agentMessage: null, agentMessages: [], queuedItems: [queued] }
    }

    const agentMessage = this.startStreamingAgentMessage(
      prepareUserTurn(
        this.deps.paths,
        { project, thread, teammates, agent },
        turn,
        userMessage.createdAt + 1
      )
    )
    return { userMessage, agentMessage, agentMessages: [agentMessage], queuedItems: [] }
  }

  resumeConversation(): void {
    const db = this.deps.db
    db.exec(`UPDATE handoff_events SET status = 'queued', dispatched_at = NULL
      WHERE status = 'dispatched'
        AND EXISTS (SELECT 1 FROM messages WHERE id = source_message_id AND turn_id IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM messages WHERE relay_id = handoff_events.id)`)
    const pending = db
      .prepare(
        "SELECT DISTINCT thread_id FROM handoff_events WHERE status IN ('queued', 'pending_confirm')"
      )
      .all() as { thread_id: string }[]
    for (const { thread_id } of pending) this.dispatchPublishedMessages(thread_id)
    this.compactHistory()
  }

  activeMessageSnapshot(message: Message): Message {
    return this.activeTurns.get(message.id)?.snapshot ?? message
  }

  canUseTurnConversation(threadId: string, agentId: string, messageId: string): boolean {
    const active = this.activeTurns.get(messageId)
    return Boolean(
      active &&
      active.threadId === threadId &&
      active.agentId === agentId &&
      !active.controller.signal.aborted &&
      active.snapshot.status === 'streaming'
    )
  }

  getActiveTurnTrigger(threadId: string, agentId: string, messageId: string): string | undefined {
    return this.canUseTurnConversation(threadId, agentId, messageId)
      ? this.activeTurns.get(messageId)?.triggerMessageId
      : undefined
  }

  listWorkingAgents(threadId: string, callerAgentId: string) {
    return this.activeTurns.listWorkingAgents(threadId, callerAgentId)
  }

  private compactHistory(): void {
    if (!this.activeTurns.stopping && compactHistoricalTurnSteps(this.deps.db)) {
      const timer = setTimeout(() => this.compactHistory(), 100)
      timer.unref()
    }
  }

  dispatchPublishedMessages(threadId: string): void {
    const thread = this.deps.repository.getThreadById(threadId)
    if (this.activeTurns.stopping || !thread || isThreadArchived(thread)) return
    while (drainNextThreadHandoff(this.handoffHost(), threadId)) {
      // Each successful drain advances one delivery.
    }
  }

  private handoffHost(): HandoffCoordinatorHost {
    return {
      db: this.deps.db,
      repository: this.deps.repository,
      broadcast: this.deps.broadcast,
      log: this.deps.log,
      resolveThreadAndProject: (threadId) => this.resolveThreadAndProject(threadId),
      hasActiveTurnsInThread: (threadId) => this.hasActiveTurnsInThread(threadId),
      setThreadStatus: (threadId, status) => this.setThreadStatus(threadId, status),
      isAgentBusy: (threadId, agentId) => Boolean(this.findActiveAgentTurn(threadId, agentId)),
      startAgentTurn: (params) => this.startStreamingAgentMessage(params)
    }
  }

  approveHandoff(handoffId: string): {
    readonly handoff: HandoffEvent
    readonly agentMessage: Message | null
  } {
    return approvePendingHandoff(this.handoffHost(), handoffId)
  }

  cancelHandoff(handoffId: string): HandoffEvent {
    return cancelPendingHandoff(this.handoffHost(), handoffId)
  }

  startStreamingAgentMessage(
    request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }
  ): Message {
    const agentMessage = createStreamingAgentMessage(
      request.thread.id,
      request.agent.id,
      request.createdAt
    )
    insertMessageRow(this.deps.db, agentMessage, request.relayId)
    this.deps.broadcast({ kind: 'message_created', message: agentMessage })
    this.runTurn({ ...request, agentMessage })
    return agentMessage
  }

  retryResume(threadId: string, messageId: string, forkSession = false): void {
    this.runTurn(
      prepareResumeRetry(
        this.deps,
        this.resolveThreadAndProject(threadId),
        messageId,
        forkSession,
        (id) => Boolean(this.findActiveAgentTurn(threadId, id))
      )
    )
  }

  stop(): Promise<void> {
    return this.activeTurns.stop()
  }

  private runTurn(params: ThreadTurnRequest): void {
    const turn = runStreamingAgentTurn({
      deps: this.deps,
      adapters: this.adapters,
      activeTurns: this.activeTurns,
      interactionRegistry: this.interactionRegistry,
      params,
      onRunning: (threadId) => this.setThreadStatus(threadId, 'running'),
      onFinished: (threadId, agentId, status, steered) =>
        this.handleTurnFinished(threadId, agentId, status, steered)
    })

    this.activeTurns.track(turn)
  }

  private handleTurnFinished(
    threadId: string,
    agentId: string,
    status: Message['status'],
    steered: boolean
  ): void {
    if (this.activeTurns.stopping) return

    if (status === 'done' || steered) {
      const nextQueued = this.turnQueue.takeNextForAgent(threadId, agentId)
      if (nextQueued) {
        this.broadcastQueue(threadId)
        this.startQueuedTurn(nextQueued)
      }
    }
    this.dispatchPublishedMessages(threadId)
  }
}
