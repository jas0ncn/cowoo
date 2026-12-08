import { createThreadEngineAdapters, type ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
export type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import { prepareResumeRetry } from './session-resume-retry.js'
import type {
  HandoffEvent,
  InteractionResponseInput,
  Message,
  PendingInteraction,
  Project,
  QueuedTurnItem,
  SendMessageInput,
  Thread,
  ThreadMessageCursor,
  ThreadStatus,
  TransportKind
} from '@cowoo/shared'
import { hasUserMessagesInThread } from '../db/thread-title.js'
import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import { buildLearnPrompt, extractLearnCommand } from '../prompts/learn-prompt.js'
import { resolveTurnImageAttachments } from '../workspace/thread-image-attachments.js'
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
  type LocalApprovalRequest
} from './pending-interaction-registry.js'
import { resolveMessageRecipients } from './thread-message-recipient.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagePage,
  listThreadMessagesFromDb,
  reconcileOrphanedStreamingMessages
} from './thread-message-store.js'
import { resolveMessageReasoning, type ThreadTurnRequest } from './thread-turn-input.js'
import { ThreadTurnQueue, type InternalQueuedTurn } from './thread-turn-queue.js'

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
  listMessagePage(threadId: string, cursor?: ThreadMessageCursor) {
    return listThreadMessagePage(this.deps.db, threadId, cursor)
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
    return true
  }

  async steerQueuedTurn(threadId: string, queueId: string): Promise<{ steered: boolean }> {
    const item = this.turnQueue.get(threadId, queueId)
    if (!item) throw new Error(`Queued message not found: ${queueId}`)

    const active = this.findActiveAgentTurn(threadId, item.targetAgentId)
    if (!active) {
      this.removeQueuedTurn(threadId, queueId)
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
    this.turnQueue.clearThread(threadId)
    this.broadcastQueue(threadId)
    let aborted = false
    for (const messageId of this.activeTurns.keys()) {
      if (this.abortTurn(threadId, messageId)) aborted = true
    }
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
    diffReferences: Message['diffReferences'] = []
  ): Message {
    const msg = createUserMessage(
      threadId,
      targetAgentId,
      content,
      now,
      attachments,
      diffReferences
    )
    insertMessageRow(this.deps.db, msg)
    this.deps.broadcast({ kind: 'message_created', message: msg })
    return msg
  }

  sendUserMessage(input: SendMessageInput & { threadId: string }): {
    readonly userMessage: Message | null
    readonly agentMessage: Message | null
    readonly agentMessages: Message[]
    readonly queuedItems: QueuedTurnItem[]
  } {
    const { thread, project } = this.resolveThreadAndProject(input.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    const recipients = resolveMessageRecipients(
      thread,
      teammates,
      input.targetAgentId,
      input.targetAgentIds
    )

    const reasoningByAgent = resolveMessageReasoning(this.deps, recipients, input)
    const attachments = input.attachments ?? []
    const diffReferences = input.diffReferences ?? []
    const idleTargets = recipients.filter((a) => !this.findActiveAgentTurn(thread.id, a.id))
    const busyTargets = recipients.filter((a) => Boolean(this.findActiveAgentTurn(thread.id, a.id)))
    const isFirstUserMessage = !hasUserMessagesInThread(this.deps.db, thread.id)
    const now = Date.now()
    const userMessage = idleTargets.length
      ? this.recordUserMessage(
          thread.id,
          idleTargets[0]!.id,
          input.content,
          attachments,
          now,
          diffReferences
        )
      : null

    const images = resolveTurnImageAttachments(this.deps.paths, thread.id, attachments)
    const learnFocus = extractLearnCommand(
      input.content,
      teammates.map((agent) => agent.name)
    )
    const agentMessages = idleTargets.map((agent, idx) =>
      this.startStreamingAgentMessage({
        project,
        thread,
        teammates,
        agent,
        prompt: learnFocus ? buildLearnPrompt(agent.name, learnFocus) : input.content,
        appendThreadTitlePrompt: isFirstUserMessage && idx === 0,
        otherMentionedAgents:
          recipients.length > 1
            ? recipients.filter((r) => r.id !== agent.id).map((r) => r.name)
            : undefined,
        createdAt: now + 1 + idx,
        reasoning: reasoningByAgent.get(agent.id),
        images,
        diffReferences
      })
    )

    const queuedItems = busyTargets.map((agent) =>
      this.turnQueue.enqueue({
        threadId: thread.id,
        targetAgentId: agent.id,
        content: input.content,
        reasoning: reasoningByAgent.get(agent.id),
        attachments,
        diffReferences,
        alreadyRecordedUserMessage: Boolean(userMessage)
      })
    )
    if (queuedItems.length > 0) this.broadcastQueue(thread.id)
    return { userMessage, agentMessage: agentMessages[0] ?? null, agentMessages, queuedItems }
  }

  private startQueuedTurn(item: InternalQueuedTurn): void {
    const { thread, project } = this.resolveThreadAndProject(item.threadId)
    const teammates = this.deps.repository.listProjectAgents(project.id)
    const agent = teammates.find((a) => a.id === item.targetAgentId)
    if (!agent) return
    const now = Date.now()
    const attachments = item.attachments ?? []
    if (!item.alreadyRecordedUserMessage) {
      this.recordUserMessage(
        thread.id,
        agent.id,
        item.content,
        attachments,
        now,
        item.diffReferences ?? []
      )
    }
    const learnFocus = extractLearnCommand(
      item.content,
      teammates.map((a) => a.name)
    )
    this.startStreamingAgentMessage({
      project,
      thread,
      teammates,
      agent,
      prompt: learnFocus ? buildLearnPrompt(agent.name, learnFocus) : item.content,
      createdAt: now + 1,
      reasoning: item.reasoning,
      images: resolveTurnImageAttachments(this.deps.paths, thread.id, attachments),
      diffReferences: item.diffReferences
    })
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
      recordUserMessage: (threadId, targetAgentId, content, attachments, now) =>
        this.recordUserMessage(threadId, targetAgentId, content, attachments, now),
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
        this.startQueuedTurn(nextQueued)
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
