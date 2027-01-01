import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  WOO_AGENT_ID,
  agentPermissionModes,
  isThreadArchived,
  type Agent,
  type AgentPermissionMode,
  type DaemonWsEvent,
  type MessageOrigin,
  type TelegramIssue,
  type TelegramPerson,
  type TelegramPosition,
  type Thread
} from '@cowoo/shared'
import type { ThreadTurnRequest } from '../../coordinator/turns/thread-turn-input.js'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import { withTransaction } from '../../db/row-mappers.js'
import type { WooSessionService } from '../../woo/woo-session.js'
import type { TelegramBot } from './telegram-bot-store.js'
import type { TelegramGroupControls } from './telegram-group-controls.js'
import type { TelegramGroupStore } from './telegram-group-store.js'
import { TelegramConnectorError, telegramError } from './telegram-issues.js'
import { telegramRequestKey, telegramTopicKey } from './telegram-position.js'
import {
  unavailableFullAccess,
  unavailableRoute,
  type RequestRoute,
  type TelegramRequestPolicy
} from './telegram-request-policy.js'
import type { TelegramRequest, TelegramRequestStore } from './telegram-request-store.js'

export class TelegramRequestRouter {
  constructor(
    private readonly deps: {
      groups: TelegramGroupStore
      controls: TelegramGroupControls
      requests: TelegramRequestStore
      repository: ProjectRepository
      runner: ThreadTurnRunner
      woo: Pick<WooSessionService, 'send'>
      policy: TelegramRequestPolicy
      now: () => number
      broadcast: (event: DaemonWsEvent) => void
      changed: () => void
      notice: (bot: TelegramBot, source: TelegramPosition, text: string) => void
    }
  ) {}

  private get db() {
    return this.deps.requests.db
  }

  drain(): void {
    const { requests, runner, woo, now } = this.deps
    for (const request of requests.queued()) {
      const route = this.deps.policy.route(request)
      if (
        !route ||
        (request.approvalStatus === 'approved' && !this.deps.policy.approvalValid(request, route))
      ) {
        this.cancel(request, route ? unavailableFullAccess : unavailableRoute)
        continue
      }
      if (request.approvalExpiresAt !== null && request.approvalExpiresAt <= now()) {
        this.cancel(request, {
          code: 'approval_expired',
          message: 'The full-access approval expired before the turn started.'
        })
        continue
      }
      try {
        const thread = route.thread ?? this.ensureThread(request, route)
        if (!thread || isThreadArchived(thread)) {
          this.cancel(request, unavailableRoute)
          continue
        }
        if (request.agentId === WOO_AGENT_ID) {
          const exists = this.db
            .prepare(
              'SELECT 1 FROM woo_turns WHERE request_message_id = ? AND source_message_id IS NULL'
            )
            .get(request.id)
          if (exists) requests.markSubmitted(request.id, null)
          else if (
            !woo.send(
              { content: request.text, quote: this.quote(request, thread.id) },
              this.origin(request)
            )
          )
            this.cancel(request, unavailableRoute)
          continue
        }
        if (runner.hasPendingTurn(thread.id, request.agentId)) continue
        runner.sendUserMessage({
          threadId: thread.id,
          targetAgentId: request.agentId,
          forceTargetAgentId: true,
          content: request.text,
          quote: this.quote(request, thread.id),
          origin: this.origin(request),
          telegramRequest: {
            id: request.id,
            onPersist: (responseId) => requests.markSubmitted(request.id, responseId)
          }
        })
      } catch {
        const current = requests.get(request.id)
        if (current?.state === 'queued') {
          this.cancel(current, {
            code: 'agent_unavailable',
            message: 'Cowoo could not start the requested turn.'
          })
          this.deps.notice(
            route.bot,
            request.source,
            'Cowoo could not start this task. Check the target and engine in Cowoo Desktop.'
          )
        }
      }
    }
  }

  decideFullAccess(id: string, approve: boolean): void {
    const { requests, changed, now } = this.deps
    const request = requests.get(id)
    if (!request || request.approvalStatus !== 'pending')
      throw telegramError('not_found', 'Pending full-access request not found.', 404)
    if ((request.approvalExpiresAt ?? 0) <= now()) {
      this.cancel(request, {
        code: 'approval_expired',
        message: 'Send a new task in Telegram.'
      })
      throw telegramError('approval_expired', 'The full-access request expired.')
    }
    const route = this.deps.policy.route(request)
    if (approve && (!route || !this.deps.policy.approvalValid(request, route))) {
      const issue = route ? unavailableFullAccess : unavailableRoute
      this.cancel(request, issue)
      throw new TelegramConnectorError(issue, 409)
    }
    requests.setApproval(id, approve ? 'approved' : 'denied', approve ? 'queued' : 'cancelled')
    changed()
  }

  authorizeTurn(input: ThreadTurnRequest): AgentPermissionMode {
    const source = input.origin?.telegram
    if (!source) throw telegramError('not_authorized', 'The Telegram source is missing.', 403)
    const { requests } = this.deps
    const request = requests.byPosition(source)
    const route = request && this.deps.policy.route(request)
    if (
      !request ||
      !route ||
      request.state === 'cancelled' ||
      !isDeepStrictEqual(request.source, source)
    ) {
      if (request?.approvalStatus === 'approved') this.cancel(request, unavailableRoute)
      throw telegramError('not_authorized', 'This Telegram request is no longer authorized.', 403)
    }
    if (
      !request.owner ||
      input.origin?.senderTrustTier !== 'owner' ||
      input.wooInternalReport ||
      input.memoryTask
    )
      return 'ask'
    const highestMode = agentPermissionModes(input.agent.engine).at(-1) ?? 'ask'
    if (input.relayId) {
      const eligible =
        request.threadId === input.thread.id &&
        request.projectId === input.project.id &&
        input.triggerMessageId &&
        this.deps.controls
          .availableAgents(input.project.id)
          .some(({ id }) => id === input.agent.id) &&
        requests.consumeOwnerHandoffElevation(
          request.id,
          input.agentMessage.id,
          input.relayId,
          input.triggerMessageId
        )
      return eligible ? highestMode : 'ask'
    }
    if (input.triggerMessageId !== request.id) return 'ask'
    if (request.approvalStatus === 'approved') return this.consumeApproval(request, input, route)
    if (!request.ownerElevationPending || !this.matchesResponse(request, input)) return 'ask'
    return requests.consumeOwnerElevation(request.id, input.agentMessage.id) ? highestMode : 'ask'
  }

  private matchesResponse(request: TelegramRequest, input: ThreadTurnRequest): boolean {
    if (
      request.state !== 'submitted' ||
      request.projectId !== input.project.id ||
      request.threadId !== input.thread.id ||
      request.agentId !== input.agent.id
    )
      return false
    if (request.agentId !== WOO_AGENT_ID) return request.responseMessageId === input.agentMessage.id
    return Boolean(
      this.db
        .prepare(`SELECT 1 FROM woo_turns
      WHERE request_message_id = ? AND response_message_id = ?
      AND state = 'running' AND source_message_id IS NULL`)
        .get(request.id, input.agentMessage.id)
    )
  }

  private consumeApproval(
    request: TelegramRequest,
    input: ThreadTurnRequest,
    route: RequestRoute
  ): AgentPermissionMode {
    const { requests, now, changed } = this.deps
    if ((request.approvalExpiresAt ?? 0) <= now()) {
      this.cancel(request, {
        code: 'approval_expired',
        message: 'The full-access approval expired before the turn started.'
      })
      throw telegramError('approval_expired', 'The full-access approval expired.')
    }
    if (!this.deps.policy.approvalValid(request, route) || !this.matchesResponse(request, input)) {
      this.cancel(request, unavailableFullAccess)
      throw new TelegramConnectorError(unavailableFullAccess, 409)
    }
    requests.setApproval(request.id, 'consumed', 'submitted')
    changed()
    return 'full-access'
  }

  enqueue(input: {
    bot: TelegramBot
    source: TelegramPosition
    person: TelegramPerson
    text: string
    agent: Pick<Agent, 'id' | 'name'>
    projectId: string
    owner: boolean
    ownerRevision: number
    groupBotGeneration: number | null
    grantId: string | null
    quotedMessageId: string | null
    threadId: string | null
  }): boolean {
    const request: TelegramRequest = {
      id: randomUUID(),
      projectId: input.projectId,
      agentId: input.agent.id,
      agentName: input.agent.name,
      source: input.source,
      requester: input.person,
      text: input.text,
      threadId: input.threadId,
      botGeneration: input.bot.generation,
      ownerRevision: input.ownerRevision,
      groupBotGeneration: input.groupBotGeneration,
      grantId: input.grantId,
      owner: input.owner,
      ownerElevationPending: input.owner,
      quotedMessageId: input.quotedMessageId,
      createdAt: this.deps.now(),
      state: 'queued',
      approvalStatus: null,
      approvalExpiresAt: null,
      approvalIssue: null,
      responseMessageId: null
    }
    return this.deps.requests.insert(request)
  }

  private ensureThread(request: TelegramRequest, route: RequestRoute): Thread | null {
    const { groups, repository, requests } = this.deps
    const group = route.group
    if (!group) {
      const direct = repository.getOrCreateDirectThread(request.projectId, request.agentId)
      if (direct) requests.setThread(request.id, direct.id)
      return direct
    }
    const key = telegramTopicKey(request.source)
    const result = withTransaction(this.db, () => {
      const current = this.deps.policy.route(request)?.group
      if (!current) return null
      const mapped = groups.topic(current, key)
      if (mapped?.threadId) {
        requests.setThread(request.id, mapped.threadId)
        return { thread: repository.getThreadById(mapped.threadId), created: false }
      }
      const title = current.chat.title || 'Telegram group'
      const created = repository.createThread({
        projectId: current.projectId,
        title:
          request.source.topic === 'chat'
            ? title
            : `${title} / ${request.source.topicTitle || `Topic ${request.source.messageThreadId}`}`
      })
      groups.saveTopic(current, key, {
        threadId: created.id,
        title: mapped?.title ?? null,
        closed: false
      })
      requests.setThread(request.id, created.id)
      return { thread: created, created: true }
    })
    if (result?.created && result.thread)
      this.deps.broadcast({ kind: 'thread_updated', thread: result.thread })
    return result?.thread ?? null
  }

  private origin(request: TelegramRequest): MessageOrigin {
    return {
      provider: 'telegram',
      externalChatId: request.source.chatId,
      externalMessageId: telegramRequestKey(request.source),
      senderTrustTier: request.owner ? 'owner' : 'collaborator',
      senderDisplayName: request.requester.displayName.slice(0, 120),
      ...(request.owner
        ? {}
        : {
            collaboratorKey: createHash('sha256')
              .update(
                JSON.stringify([
                  request.source.bindingId,
                  request.source.bindingRevision,
                  request.requester.userId
                ])
              )
              .digest('hex')
          }),
      telegram: request.source
    }
  }

  private quote(request: TelegramRequest, threadId: string) {
    if (!request.quotedMessageId) return undefined
    const row = this.db
      .prepare(`SELECT id, content FROM messages WHERE id = ? AND thread_id = ? AND status = 'done'
      AND turn_anchor = 0`)
      .get(request.quotedMessageId, threadId) as { id: string; content: string } | undefined
    return row?.content && row.content.length <= 1600
      ? {
          scope: 'message' as const,
          sourceMessageId: row.id,
          parts: [{ messageId: row.id, text: row.content }]
        }
      : undefined
  }

  private cancel(request: TelegramRequest, issue: TelegramIssue): void {
    this.deps.requests.cancel(request, issue)
    if (request.approvalStatus) this.deps.changed()
  }
}
