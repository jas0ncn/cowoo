import type { Agent, DaemonWsEvent, Message } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { PrivateInquiryStore, type AskInput, type ExchangeView } from './private-inquiry-store.js'

type TurnStarter = Pick<
  ThreadTurnRunner,
  'startStreamingAgentMessage' | 'abortThread' | 'hasActiveTurnsInThread'
>

export interface PrivateInquiryDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly runner: TurnStarter
  readonly broadcast: (event: DaemonWsEvent) => void
  /** Queues an internal Chief event for a deliverable reply; false when it could not be queued. */
  readonly enqueueChiefReply: (
    threadId: string,
    replyMessageId: string,
    requestMessageId: string
  ) => boolean
}

function recipientPrompt(
  exchange: ExchangeView,
  question: string,
  sources: readonly string[]
): string {
  return [
    `[Private internal question from Chief — coordination ${exchange.coordinationId}]`,
    'Chief needs a fact-check. Answer only from what you can verify. This conversation is private: do not publish to any task thread, do not mention this question elsewhere, and do not create threads or handoffs.',
    sources.length
      ? `You may read these project threads (read-only) with cowoo chief call read_source_thread --stdin: ${sources.join(', ')}.`
      : 'No source threads were provided.',
    'Finish by calling cowoo chief call reply_to_chief --stdin exactly once with your answer. Plain output is not delivered.',
    '',
    'Question:',
    question
  ].join('\n')
}

/**
 * Runs isolated recipient turns for private inquiries and routes answers back to Chief.
 * Waiting costs nothing: engine turns start only when an exchange is claimed.
 */
export class PrivateInquiryService {
  readonly store: PrivateInquiryStore

  get db(): DatabaseSync {
    return this.deps.db
  }

  constructor(private readonly deps: PrivateInquiryDeps) {
    this.store = new PrivateInquiryStore(deps.db)
  }

  ask(input: AskInput): ExchangeView {
    const exchange = this.store.ask(input)
    this.pump(exchange.threadId)
    return exchange
  }

  retry(exchangeId: string): ExchangeView {
    const exchange = this.store.retry(exchangeId)
    this.pump(exchange.threadId)
    return exchange
  }

  cancel(coordinationId: string, state: 'cancelled' | 'superseded' | 'closed'): void {
    const threads = this.store.listSessionThreads(coordinationId)
    this.store.endCoordinationById(coordinationId, state)
    for (const threadId of threads) this.deps.runner.abortThread(threadId)
  }

  /** Recipient's reply tool. The answer is stored; delivery to Chief only if still wanted. */
  reply(threadId: string, agentId: string, text: string): { delivered: boolean } {
    const exchange = this.store.dispatchedExchange(threadId)
    if (!exchange) throw new Error('This private inquiry is no longer open.')
    const result = this.store.recordReply(exchange.id, agentId, text)
    if (result.deliver) this.deliver(exchange, result.replyMessageId)
    return { delivered: result.deliver }
  }

  turnFinished(threadId: string, _messageId: string, status: Message['status']): void {
    if (!this.store.isPrivateThread(threadId)) return
    const open = this.store.dispatchedExchange(threadId)
    if (open) {
      this.store.fail(
        open.id,
        status === 'done' ? 'Recipient finished without replying' : `Turn ${status}`
      )
    }
    this.pump(threadId)
  }

  /** After restart: ask again what was in flight (if still wanted) and hand over unsent replies. */
  recover(): void {
    for (const threadId of this.store.recover().sessionThreadIds) this.pump(threadId)
    for (const exchange of this.store.listUndeliveredReplies()) {
      const reply = this.store.replyMessageIdOf(exchange.id)
      if (reply) this.deliver(exchange, reply)
    }
  }

  private deliver(exchange: ExchangeView, replyMessageId: string): void {
    const requestId = this.store.requestMessageIdOf(exchange.coordinationId)
    if (requestId && this.deps.enqueueChiefReply(exchange.threadId, replyMessageId, requestId)) {
      this.store.markReplyDelivered(exchange.id)
    }
  }

  private pump(threadId: string): void {
    if (this.deps.runner.hasActiveTurnsInThread(threadId)) return
    const exchange = this.store.claimNext(threadId)
    if (!exchange) return
    try {
      const thread = this.deps.repository.getThreadById(threadId)
      const project = this.deps.repository.getProjectById(exchange.projectId)
      const agent = this.deps.repository.getAgentById(exchange.recipientAgentId)
      if (!thread || !project || !agent || agent.archivedAt != null) {
        throw new Error('Recipient is unavailable.')
      }
      const request = this.store.requestFor(exchange.id)
      const teammates: Agent[] = [agent]
      this.deps.runner.startStreamingAgentMessage({
        project,
        thread,
        agent,
        teammates,
        prompt: recipientPrompt(exchange, request.content, request.sourceThreadIds),
        triggerMessageId: exchange.requestMessageId,
        createdAt: Date.now()
      })
    } catch (error) {
      this.store.fail(exchange.id, error instanceof Error ? error.message : String(error))
    }
  }
}
