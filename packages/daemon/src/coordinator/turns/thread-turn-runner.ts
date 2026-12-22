import { ThreadEngineSessions } from './thread-engine-sessions.js'
import { randomUUID } from 'node:crypto'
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
  type QueuedTurnItem,
  type SendMessageInput,
  type ThreadStatus,
  type TransportKind
} from '@cowoo/shared'
import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import { UserMessageDelivery } from './user-message-delivery.js'
import { abortActiveTurn, ActiveAgentTurns } from './active-agent-turns.js'
import { runStreamingAgentTurn, type TurnFinishDetail } from './agent-turn-executor.js'
import { listThreadHandoffs } from '../handoffs/handoff-dispatcher.js'
import {
  approvePendingHandoff,
  cancelPendingHandoff,
  drainNextThreadHandoff
} from '../handoffs/thread-handoff-coordinator.js'
import { DiscussionCoordinator } from '../discussions/discussion-coordinator.js'
import { discussionIdFromRelayId } from '../../db/row-mappers.js'
import { buildRunnerHosts, resolveThreadAndProjectFromRepo } from './thread-runner-hosts.js'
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
import { settleUserDelivery } from './steer-queued-turn.js'
import { ThreadTurnQueue, type InternalQueuedTurn } from './thread-turn-queue.js'
import { prepareUserTurn, tryDispatchDistillCommand } from './prepare-user-turn.js'
import { prepareUserMessage, publishUserMessage } from '../../chat/messages/record-user-message.js'
import {
  listStreamingTurnIds,
  reconcileStaleRunningThreads,
  reconcileStartupThreadStates,
  reconcileStoppedTurn,
  settleThreadStatusWhenIdle,
  updateAndBroadcastThreadStatus
} from './thread-status-reconciler.js'

export class ThreadTurnRunner {
  private readonly adapters: Record<TransportKind, AgentEngineAdapter>
  private readonly sessions = new ThreadEngineSessions()
  private readonly activeTurns = new ActiveAgentTurns()
  private readonly interactionRegistry = new PendingInteractionRegistry()
  private readonly delivery: UserMessageDelivery
  private readonly turnQueue = new ThreadTurnQueue()
  private readonly connectorAuthHost: ReturnType<typeof createConnectorAuthInteractionHost>
  private readonly daemonInstanceId: string
  private readonly hosts: ReturnType<typeof buildRunnerHosts>
  readonly discussionCoordinator: DiscussionCoordinator

  constructor(private readonly deps: ThreadTurnRunnerDeps) {
    this.daemonInstanceId = deps.daemonInstanceId ?? randomUUID()
    this.adapters = createThreadEngineAdapters(deps)
    this.delivery = new UserMessageDelivery(
      deps,
      this.activeTurns,
      this.turnQueue,
      this.adapters,
      (item) => this.startQueuedTurn(item)
    )
    this.connectorAuthHost = createConnectorAuthInteractionHost(
      this.interactionRegistry,
      deps.broadcast
    )
    this.hosts = buildRunnerHosts({
      deps: this.deps,
      activeTurns: this.activeTurns,
      interactionRegistry: this.interactionRegistry,
      hasActiveTurnsInThread: (threadId) => this.hasActiveTurnsInThread(threadId),
      setThreadStatus: (threadId, status) => this.setThreadStatus(threadId, status),
      startAgentTurn: (params) => this.startStreamingAgentMessage(params),
      abortThread: (threadId) => this.abortThread(threadId)
    })
    this.discussionCoordinator = new DiscussionCoordinator(this.hosts.discussionHost)
    reconcileStartupThreadStates(this.hosts.handoffHost, deps.paths)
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

  removeQueuedTurn(threadId: string, queueId: string) {
    return this.delivery.removeQueuedTurn(threadId, queueId)
  }

  steerQueuedTurn(threadId: string, queueId: string) {
    return this.delivery.steerQueuedTurn(threadId, queueId)
  }

  abortTurn(threadId: string, messageId: string): boolean {
    const active = this.activeTurns.get(messageId)
    if (active) return abortActiveTurn(active, threadId)
    return reconcileStoppedTurn(this.deps, this.hosts.handoffHost, threadId, messageId)
  }

  abortThread(threadId: string): boolean {
    this.delivery.clear(threadId)
    let aborted = false
    for (const id of listStreamingTurnIds(this.deps.db, threadId))
      aborted = this.abortTurn(threadId, id) || aborted
    return aborted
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

  hasActiveTurnsInThread(threadId: string): boolean {
    return [...this.activeTurns.values()].some((entry) => entry.threadId === threadId)
  }

  hasPendingTurn(threadId: string, agentId: string): boolean {
    return (
      Boolean(this.activeTurns.findForAgent(threadId, agentId)) ||
      this.turnQueue.list(threadId).some((item) => item.targetAgentId === agentId)
    )
  }

  readonly recordTurnAction = this.activeTurns.recordCommunication.bind(this.activeTurns)

  private setThreadStatus(threadId: string, status: ThreadStatus): void {
    updateAndBroadcastThreadStatus(this.deps, threadId, status)
  }

  reconcileStaleRunningThreads(threadIds?: readonly string[]): void {
    reconcileStaleRunningThreads(this.hosts.handoffHost, threadIds)
  }

  private startQueuedTurn(item: InternalQueuedTurn): void {
    const { project, thread } = resolveThreadAndProjectFromRepo(this.deps, item.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    const agent = teammates.find(({ id }) => id === item.targetAgentId)
    if (!agent) {
      if (item.published) settleUserDelivery(this.deps, item.id, 'cancelled')
      return
    }

    if (item.published) settleUserDelivery(this.deps, item.id, null)
    const published = item.published
      ? { triggerMessageId: item.id, appendThreadTitlePrompt: false }
      : publishUserMessage(this.deps, item, item.id)
    const started = this.startStreamingAgentMessage(
      prepareUserTurn(
        this.deps.paths,
        { project, thread, teammates, agent },
        { ...item, ...published },
        Date.now()
      )
    )
    if (item.published || item.origin) this.discussionCoordinator.trackUserTurn(started, item.id)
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
    const { project, thread } = resolveThreadAndProjectFromRepo(this.deps, input.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    if (tryDispatchDistillCommand(this.deps, thread, teammates, input)) {
      return { userMessage: null, agentMessage: null, agentMessages: [], queuedItems: [] }
    }
    const { agent, turn } = prepareUserMessage(this.deps, thread, teammates, input)
    this.discussionCoordinator.onUserMessage(thread.id)

    if (this.activeTurns.findForAgent(thread.id, agent.id)) {
      if (!input.origin && !input.forceTargetAgentId) {
        const { userMessage } = publishUserMessage(this.deps, turn, undefined, true)
        const queued = this.turnQueue.enqueue(turn, userMessage.id)
        this.delivery.broadcastQueue(thread.id)
        void this.delivery.steerPending(thread.id, agent.id)
        return { userMessage, agentMessage: null, agentMessages: [], queuedItems: [queued] }
      }
      const queued = this.turnQueue.enqueue(turn)
      this.delivery.broadcastQueue(thread.id)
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
    if (!input.forceTargetAgentId)
      this.discussionCoordinator.trackUserTurn(agentMessage, userMessage.id)
    return { userMessage, agentMessage, agentMessages: [agentMessage], queuedItems: [] }
  }

  resumeConversation(): void {
    resumePendingThreadConversations(
      this.deps.db,
      () => this.activeTurns.stopping,
      (threadId) => this.dispatchPublishedMessages(threadId)
    )
    this.discussionCoordinator.reconcileStartupDiscussions()
  }

  activeMessageSnapshot(message: Message): Message {
    return this.activeTurns.get(message.id)?.snapshot ?? message
  }

  canUseTurnConversation(threadId: string, agentId: string, messageId: string): boolean {
    return Boolean(this.getActiveTurn(threadId, agentId, messageId))
  }

  getActiveTurn(threadId: string, agentId: string, messageId: string) {
    return this.activeTurns.findLiveTurn(threadId, agentId, messageId)
  }

  listWorkingAgents(threadId: string, callerAgentId: string) {
    return this.activeTurns.listWorkingAgents(threadId, callerAgentId)
  }

  dispatchPublishedMessages(threadId: string): void {
    const thread = this.deps.repository.getThreadById(threadId)
    if (this.activeTurns.stopping || !thread || isThreadArchived(thread)) return
    while (drainNextThreadHandoff(this.hosts.handoffHost, threadId)) {
      // Each successful drain advances one delivery.
    }
    void this.delivery.steerPendingAgentMessages(threadId)
  }

  dispatchDiscussionMessages(threadId: string): void {
    const thread = this.deps.repository.getThreadById(threadId)
    if (this.activeTurns.stopping || !thread || isThreadArchived(thread)) return
    while (this.discussionCoordinator.drainNextPeerMessage(threadId)) {
      // Each successful drain dispatches one peer message.
    }
    void this.delivery.steerPendingAgentMessages(threadId)
    this.discussionCoordinator.scheduleHeartbeatIfStalled(threadId)
  }

  approveHandoff(handoffId: string) {
    return approvePendingHandoff(this.hosts.handoffHost, handoffId)
  }

  cancelHandoff(handoffId: string): HandoffEvent {
    return cancelPendingHandoff(this.hosts.handoffHost, handoffId)
  }

  startStreamingAgentMessage(
    request: Omit<ThreadTurnRequest, 'agentMessage'> & { readonly createdAt: number }
  ): Message {
    const agentMessage = createStreamingAgentMessage(
      request.thread.id,
      request.agent.id,
      request.createdAt,
      discussionIdFromRelayId(request.relayId),
      request.triggerMessageId
    )
    insertMessageRow(this.deps.db, agentMessage, request.relayId, this.daemonInstanceId)
    this.deps.broadcast({ kind: 'message_created', message: agentMessage })
    this.runTurn({ ...request, agentMessage })
    return agentMessage
  }

  retryResume(threadId: string, messageId: string, forkSession = false): void {
    this.runTurn(
      prepareResumeRetry(
        this.deps,
        resolveThreadAndProjectFromRepo(this.deps, threadId),
        messageId,
        forkSession,
        (id) => Boolean(this.activeTurns.findForAgent(threadId, id)),
        this.daemonInstanceId
      )
    )
  }

  closeIdleSessions(threadId: string) {
    return this.sessions.clear(threadId)
  }

  async stop(): Promise<void> {
    this.discussionCoordinator.stop()
    const activeThreadIds = new Set([...this.activeTurns.values()].map((turn) => turn.threadId))
    await this.activeTurns.stop()
    await this.sessions.clear()
    const host = this.hosts.handoffHost
    for (const threadId of activeThreadIds) settleThreadStatusWhenIdle(host, threadId)
  }

  private runTurn(params: ThreadTurnRequest): void {
    this.discussionCoordinator.onParticipantTurnStarted(params.thread.id, params.agent.id)
    const turn = runStreamingAgentTurn({
      sessions: this.sessions,
      deps: this.deps,
      adapters: this.adapters,
      activeTurns: this.activeTurns,
      interactionRegistry: this.interactionRegistry,
      params,
      onReady: () => void this.delivery.steerPending(params.thread.id, params.agent.id),
      onRunning: (threadId) => this.setThreadStatus(threadId, 'running'),
      onFinished: (detail) => this.handleTurnFinished(detail)
    })

    this.activeTurns.track(turn, params.agentMessage.id, this.deps.log)
  }

  private handleTurnFinished(input: TurnFinishDetail): void {
    const { threadId, agentId, status, steered } = input
    if (this.activeTurns.stopping || (status !== 'done' && !steered)) {
      this.delivery.cancelPending(threadId, agentId)
    }
    if (this.activeTurns.stopping) {
      settleThreadStatusWhenIdle(this.hosts.handoffHost, threadId)
      return
    }

    if (status === 'done' || steered) {
      const nextQueued = this.turnQueue.takeNextForAgent(threadId, agentId)
      if (nextQueued) {
        this.delivery.broadcastQueue(threadId)
        this.startQueuedTurn(nextQueued)
      }
    }
    this.dispatchPublishedMessages(threadId)
    this.dispatchDiscussionMessages(threadId)
    this.discussionCoordinator.onTurnFinished(input)
  }
}
