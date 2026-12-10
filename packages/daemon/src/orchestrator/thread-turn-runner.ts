import { createThreadEngineAdapters, type ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
export type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import { prepareResumeRetry } from './session-resume-retry.js'
import type {
  HandoffEvent,
  InteractionResponseInput,
  Message,
  MessageOrigin,
  PendingConnectorAuthInteraction,
  PendingInteraction,
  Project,
  QueuedTurnItem,
  SendMessageInput,
  Thread,
  ThreadStatus,
  TransportKind
} from '@cowoo/shared'
import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import { cleanOrphanThreadAttachments } from './thread-attachment-orphans.js'
import {
  abortActiveTurn,
  ActiveAgentTurns,
  runStreamingAgentTurn,
  type ActiveTurnRecord
} from './agent-turn-executor.js'
import { listThreadHandoffs } from './handoff-dispatcher.js'
import {
  approvePendingHandoff,
  cancelPendingHandoff,
  drainNextThreadHandoff,
  type HandoffCoordinatorHost
} from './thread-handoff-coordinator.js'
import {
  PendingInteractionRegistry,
  type LocalApprovalRequest,
  type LocalConnectorAuthRequest
} from './pending-interaction-registry.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb,
  reconcileOrphanedStreamingMessages
} from './thread-message-store.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import { ThreadTurnQueue } from './thread-turn-queue.js'
import { startQueuedTurn } from './thread-queued-turn-start.js'
import { sendUserMessage as dispatchUserMessage } from './thread-turn-send-message.js'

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
      startQueuedTurn(this.queuedTurnHost(), item)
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

  registerConnectorAuthInteraction(
    params: LocalConnectorAuthRequest,
    onCancelled?: () => void
  ): { readonly requestId: string; readonly interaction: PendingConnectorAuthInteraction } {
    return this.interactionRegistry.registerConnectorAuth(
      params,
      (interaction) => this.deps.broadcast({ kind: 'interaction_requested', interaction }),
      onCancelled
    )
  }

  updateConnectorAuthInteraction(
    requestId: string,
    patch: Partial<
      Pick<PendingConnectorAuthInteraction, 'status' | 'qrUrl' | 'expiresAt' | 'errorMessage'>
    >
  ): void {
    const updated = this.interactionRegistry.updateConnectorAuth(requestId, patch)
    if (updated) {
      this.deps.broadcast({ kind: 'interaction_requested', interaction: updated })
    }
  }

  resolveConnectorAuthInteraction(requestId: string): void {
    const entry = this.interactionRegistry.take(requestId)
    if (!entry) return
    this.interactionRegistry.resolveLocal(requestId, { kind: 'connector_auth', cancelled: false })
    this.deps.broadcast({
      kind: 'interaction_resolved',
      threadId: entry.interaction.threadId,
      requestId
    })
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
    this.deps.broadcast({ kind: 'thread_status_changed', threadId, status })
  }

  private resolveThreadAndProject(threadId: string): { thread: Thread; project: Project } {
    const thread = this.deps.repository.getThreadById(threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    const project = this.deps.repository.getProjectById(thread.projectId)
    if (!project) throw new Error(`Project not found: ${thread.projectId}`)
    return { thread, project }
  }

  private recordUserMessage(
    threadId: string,
    targetAgentId: string,
    content: string,
    attachments: Message['attachments'] = [],
    now = Date.now(),
    diffReferences: Message['diffReferences'] = [],
    recipientAgentIds: readonly string[] = [],
    origin?: MessageOrigin
  ): Message {
    const msg = createUserMessage(
      threadId,
      targetAgentId,
      content,
      now,
      attachments,
      diffReferences,
      recipientAgentIds,
      origin
    )
    insertMessageRow(this.deps.db, msg)
    this.deps.broadcast({ kind: 'message_created', message: msg })
    return msg
  }

  private queuedTurnHost() {
    return {
      deps: this.deps,
      resolveThreadAndProject: (threadId: string) => this.resolveThreadAndProject(threadId),
      recordUserMessage: this.recordUserMessage.bind(this),
      startStreamingAgentMessage: (
        request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }
      ) => this.startStreamingAgentMessage(request)
    }
  }

  sendUserMessage(
    input: SendMessageInput & {
      readonly threadId: string
      readonly origin?: MessageOrigin
      readonly connectorContextHintByAgentId?: ReadonlyMap<string, string>
    }
  ): {
    readonly userMessage: Message | null
    readonly agentMessage: Message | null
    readonly agentMessages: Message[]
    readonly queuedItems: QueuedTurnItem[]
  } {
    return dispatchUserMessage(
      {
        ...this.queuedTurnHost(),
        turnQueue: this.turnQueue,
        findActiveAgentTurn: (threadId, agentId) => this.findActiveAgentTurn(threadId, agentId),
        broadcastQueue: (threadId) => this.broadcastQueue(threadId)
      },
      input
    )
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
      recordUserMessage: this.recordUserMessage.bind(this),
      startAgentTurn: (params) => this.startStreamingAgentMessage(params)
    }
  }

  approveHandoff(handoffId: string): {
    readonly handoff: HandoffEvent
    readonly agentMessage: Message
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
    insertMessageRow(this.deps.db, agentMessage)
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
        startQueuedTurn(this.queuedTurnHost(), nextQueued)
        return
      }
    }
    if (status === 'done') {
      drainNextThreadHandoff(this.handoffHost(), threadId)
    } else if (!this.hasActiveTurnsInThread(threadId)) {
      this.setThreadStatus(threadId, 'idle')
    }
  }
}
