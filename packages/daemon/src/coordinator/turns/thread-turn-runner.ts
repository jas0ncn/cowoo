import {
  createConnectorAuthInteractionHost,
  createThreadEngineAdapters,
  resumePendingThreadConversations,
  type ThreadTurnRunnerDeps
} from './thread-turn-runner-deps.js'
export type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import { prepareResumeRetry } from './session-resume-retry.js'
import {
  isThreadArchived,
  type HandoffEvent,
  type InteractionResponseInput,
  type Message,
  type MessageOrigin,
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
import { abortActiveTurn, ActiveAgentTurns } from './active-agent-turns.js'
import { runStreamingAgentTurn } from './agent-turn-executor.js'
import { listThreadHandoffs } from '../handoffs/handoff-dispatcher.js'
import {
  approvePendingHandoff,
  cancelPendingHandoff,
  drainNextThreadHandoff,
  type HandoffCoordinatorHost
} from '../handoffs/thread-handoff-coordinator.js'
import {
  PendingInteractionRegistry,
  type LocalApprovalRequest,
  type LocalConnectorAuthRequest
} from './pending-interaction-registry.js'
import {
  createStreamingAgentMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../../chat/messages/thread-message-store.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import { steerQueuedTurn } from './steer-queued-turn.js'
import { ThreadTurnQueue, type InternalQueuedTurn } from './thread-turn-queue.js'
import { prepareUserTurn, tryDispatchDistillCommand } from './prepare-user-turn.js'
import { prepareUserMessage, publishUserMessage } from '../../chat/messages/record-user-message.js'
import {
  reconcileStaleRunningThreads,
  reconcileStartupThreadStates,
  settleThreadStatusWhenIdle,
  updateAndBroadcastThreadStatus
} from './thread-status-reconciler.js'

export class ThreadTurnRunner {
  private readonly adapters: Record<TransportKind, AgentEngineAdapter>
  private readonly activeTurns = new ActiveAgentTurns()
  private readonly interactionRegistry = new PendingInteractionRegistry()
  private readonly turnQueue = new ThreadTurnQueue()
  private readonly connectorAuthHost: ReturnType<typeof createConnectorAuthInteractionHost>

  constructor(private readonly deps: ThreadTurnRunnerDeps) {
    this.adapters = createThreadEngineAdapters(deps)
    this.connectorAuthHost = createConnectorAuthInteractionHost(
      this.interactionRegistry,
      deps.broadcast
    )
    reconcileStartupThreadStates(this.handoffHost(), deps.paths)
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

  listAllInteractions(): PendingInteraction[] {
    return this.interactionRegistry.listAll()
  }

  listThreadQueue(threadId: string): QueuedTurnItem[] {
    return this.turnQueue.list(threadId)
  }

  removeQueuedTurn(threadId: string, queueId: string): boolean {
    if (this.activeTurns.isSteering(queueId)) return false
    const removed = this.turnQueue.remove(threadId, queueId)
    if (!removed) return false
    this.broadcastQueue(threadId)
    this.cleanQueuedAttachments(threadId, removed)
    return true
  }

  steerQueuedTurn(threadId: string, queueId: string): Promise<{ steered: boolean }> {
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

  abortTurn(threadId: string, messageId: string): boolean {
    return abortActiveTurn(this.activeTurns.get(messageId), threadId)
  }

  abortThread(threadId: string): boolean {
    const cleared = this.turnQueue.clearThread(threadId)
    this.broadcastQueue(threadId)
    for (const item of cleared) this.cleanQueuedAttachments(threadId, item)
    let aborted = false
    for (const id of this.activeTurns.keys()) aborted = this.abortTurn(threadId, id) || aborted
    return aborted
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

  requestLocalApproval(params: LocalApprovalRequest) {
    return this.interactionRegistry.requestLocalApproval(params, (interaction) =>
      this.deps.broadcast({ kind: 'interaction_requested', interaction })
    )
  }

  registerConnectorAuthInteraction(params: LocalConnectorAuthRequest, onCancelled?: () => void) {
    return this.connectorAuthHost.register(params, onCancelled)
  }

  updateConnectorAuthInteraction(
    ...args: Parameters<ThreadTurnRunner['connectorAuthHost']['update']>
  ): void {
    this.connectorAuthHost.update(...args)
  }

  resolveConnectorAuthInteraction(requestId: string): void {
    this.connectorAuthHost.resolve(requestId)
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

  hasActiveTurnsInThread(threadId: string): boolean {
    return [...this.activeTurns.values()].some((entry) => entry.threadId === threadId)
  }

  hasPendingTurn(threadId: string, agentId: string): boolean {
    return (
      Boolean(this.activeTurns.findForAgent(threadId, agentId)) ||
      this.turnQueue.list(threadId).some((item) => item.targetAgentId === agentId)
    )
  }

  private setThreadStatus(threadId: string, status: ThreadStatus): void {
    updateAndBroadcastThreadStatus(this.deps, threadId, status)
  }

  reconcileStaleRunningThreads(threadIds?: readonly string[]): void {
    reconcileStaleRunningThreads(this.handoffHost(), threadIds)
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

    const published = publishUserMessage(this.deps, item, item.id)
    this.startStreamingAgentMessage(
      prepareUserTurn(
        this.deps.paths,
        { project, thread, teammates, agent },
        { ...item, ...published },
        published.userMessage.createdAt + 1
      )
    )
  }

  sendUserMessage(
    input: SendMessageInput & {
      readonly threadId: string
      readonly origin?: MessageOrigin
      readonly forceTargetAgentId?: boolean
      readonly connectorContextHintByAgentId?: ReadonlyMap<string, string>
    }
  ): {
    readonly userMessage: Message | null
    readonly agentMessage: Message | null
    readonly agentMessages: Message[]
    readonly queuedItems: QueuedTurnItem[]
  } {
    const { project, thread } = this.resolveThreadAndProject(input.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    if (tryDispatchDistillCommand(this.deps, thread, teammates, input)) {
      return { userMessage: null, agentMessage: null, agentMessages: [], queuedItems: [] }
    }
    const { agent, turn } = prepareUserMessage(this.deps, thread, teammates, input)

    if (this.activeTurns.findForAgent(thread.id, agent.id)) {
      const queued = this.turnQueue.enqueue(turn)
      this.broadcastQueue(thread.id)
      return { userMessage: null, agentMessage: null, agentMessages: [], queuedItems: [queued] }
    }

    const published = publishUserMessage(this.deps, turn)
    const { userMessage } = published
    const agentMessage = this.startStreamingAgentMessage(
      prepareUserTurn(
        this.deps.paths,
        { project, thread, teammates, agent },
        { ...turn, ...published },
        userMessage.createdAt + 1
      )
    )
    return { userMessage, agentMessage, agentMessages: [agentMessage], queuedItems: [] }
  }

  resumeConversation(): void {
    resumePendingThreadConversations(
      this.deps.db,
      () => this.activeTurns.stopping,
      (threadId) => this.dispatchPublishedMessages(threadId)
    )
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
      isAgentBusy: (threadId, agentId) => Boolean(this.activeTurns.findForAgent(threadId, agentId)),
      startAgentTurn: (params) => this.startStreamingAgentMessage(params)
    }
  }

  approveHandoff(handoffId: string) {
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
        (id) => Boolean(this.activeTurns.findForAgent(threadId, id))
      )
    )
  }

  async stop(): Promise<void> {
    const activeThreadIds = new Set([...this.activeTurns.values()].map((turn) => turn.threadId))
    await this.activeTurns.stop()
    const host = this.handoffHost()
    for (const threadId of activeThreadIds) settleThreadStatusWhenIdle(host, threadId)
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
    if (this.activeTurns.stopping) {
      settleThreadStatusWhenIdle(this.handoffHost(), threadId)
      return
    }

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
