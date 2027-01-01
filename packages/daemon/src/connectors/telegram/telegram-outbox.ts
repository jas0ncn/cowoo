import { randomUUID } from 'node:crypto'
import { TelegramApiError } from '@cowoo/connector'
import type {
  DaemonWsEvent,
  TelegramDelivery,
  TelegramIssue,
  TelegramPosition
} from '@cowoo/shared'
import type { TelegramBotRegistry, TelegramTransport } from './telegram-bot-registry.js'
import type { TelegramBot, TelegramBotStore } from './telegram-bot-store.js'
import type { TelegramGroupControls } from './telegram-group-controls.js'
import type { TelegramGroupStore } from './telegram-group-store.js'
import { telegramConnectionIssue } from './telegram-issues.js'
import type { TelegramRequestPolicy } from './telegram-request-policy.js'
import {
  TelegramDeliveryStore,
  uncertainDelivery,
  type DeliveryJob
} from './telegram-delivery-store.js'
import type { TelegramRequest, TelegramRequestStore } from './telegram-request-store.js'

const changedRoute: TelegramIssue = {
  code: 'binding_changed',
  message: 'The original Telegram destination is no longer authorized.'
}
export class TelegramOutbox {
  private readonly deliveries: TelegramDeliveryStore
  private readonly abort = new AbortController()
  private readonly sending = new Set<string>()
  private readonly jobs = new Map<string, Promise<unknown>>()

  constructor(
    private readonly deps: {
      bots: TelegramBotStore
      groups: TelegramGroupStore
      registry: TelegramBotRegistry
      controls: TelegramGroupControls
      policy: TelegramRequestPolicy
      requests: TelegramRequestStore
      client: TelegramTransport
      now: () => number
      changed: () => void
      broadcast: (event: DaemonWsEvent) => void
    }
  ) {
    this.deliveries = new TelegramDeliveryStore(deps)
  }

  recover(): void {
    this.deliveries.recover()
  }

  async dispose(): Promise<void> {
    this.abort.abort()
    await Promise.allSettled(this.jobs.values())
  }

  list(threadId: string): TelegramDelivery[] {
    return this.deliveries.list(threadId)
  }

  drain(): void {
    if (this.abort.signal.aborted) return
    this.deliveries.collect()
    for (const job of this.deliveries.ready()) {
      const request = this.deps.requests.get(job.delivery.requestMessageId)
      const route = request?.state === 'finished' ? this.deps.policy.route(request) : null
      if (!request || !route) {
        this.deliveries.update(
          job,
          'cancelled',
          request ? this.deps.policy.routeIssue(request) : changedRoute
        )
        continue
      }
      if ((job.delivery.issue?.retryAt ?? 0) > this.deps.now()) continue
      const author = this.deliveries.responseAuthor(job.delivery.responseMessageId) ?? {
        id: request.agentId,
        name: request.agentName
      }
      const ingressBot = route.bot
      let bot = ingressBot
      if (job.delivery.sendingBotId) {
        const previousBot = this.deps.bots.get(job.delivery.sendingBotId)
        if (
          previousBot &&
          previousBot.generation === job.botGeneration &&
          this.eligibleSpeaker(request, previousBot, job.groupBotGeneration)
        )
          bot = previousBot
      } else if (route.group) {
        const speaker = this.deps.bots
          .list()
          .find(
            (item) =>
              item.role === 'agent' &&
              item.agentId === author.id &&
              this.eligibleSpeaker(request, item, null)
          )
        if (speaker) bot = speaker
      }
      if (this.sending.has(bot.id) || this.deliveries.botRateLimited(bot.id)) continue
      const membership = route.group && this.deps.groups.configuredBot(route.group.id, bot.id)
      job.botGeneration = bot.generation
      job.groupBotGeneration = membership ? membership.generation : null
      job.delivery = { ...job.delivery, sendingBotId: bot.id }
      this.sending.add(bot.id)
      const work = this.sendPart(job, request, bot, author)
        .catch(() => {
          this.deliveries.update(job, 'uncertain', uncertainDelivery)
        })
        .finally(() => {
          this.sending.delete(bot.id)
          this.jobs.delete(job.delivery.id)
        })
      this.jobs.set(job.delivery.id, work)
    }
  }

  notice(
    bot: TelegramBot,
    source: TelegramPosition,
    text: string,
    { bindingCommand = false }: { bindingCommand?: boolean } = {}
  ): Promise<string | null> {
    if (this.abort.signal.aborted || (!bindingCommand && this.sending.has(bot.id)))
      return Promise.resolve(null)
    if (!bindingCommand) this.sending.add(bot.id)
    const id = randomUUID()
    const work = (async () => {
      const token = await this.deps.registry.decrypt(bot)
      if (!this.deps.registry.current(bot) || this.abort.signal.aborted) return null
      return this.deps.client.sendMessage(token, this.destination(source, text), this.abort.signal)
    })()
      .catch(() => null)
      .finally(() => {
        if (!bindingCommand) this.sending.delete(bot.id)
        this.jobs.delete(id)
      })
    this.jobs.set(id, work)
    return work
  }

  private eligibleSpeaker(
    request: TelegramRequest,
    bot: TelegramBot,
    generation: number | null
  ): boolean {
    if (!this.deps.registry.isUsable(bot)) return false
    const source = request.source
    if (source.chatType === 'private') return bot.id === source.botId
    const configured = source.bindingId && this.deps.groups.configuredBot(source.bindingId, bot.id)
    return Boolean(
      configured &&
      configured.enabled &&
      configured.membership === 'member' &&
      (generation === null || configured.generation === generation) &&
      this.deps.controls.belongsToProject(bot, request.projectId)
    )
  }

  private async sendPart(
    job: DeliveryJob,
    request: TelegramRequest,
    bot: TelegramBot,
    author: { id: string; name: string }
  ): Promise<void> {
    const { registry, client, policy } = this.deps
    this.deliveries.update(job, 'sending', null)
    let transportStarted = false
    try {
      const token = await registry.decrypt(bot)
      const live = registry.current(bot)
      if (
        !policy.route(request) ||
        !live ||
        !this.eligibleSpeaker(request, live, job.groupBotGeneration) ||
        this.abort.signal.aborted
      ) {
        this.deliveries.update(job, 'cancelled', policy.routeIssue(request))
        return
      }
      const content = job.chunks[job.delivery.sentParts]
      if (!content) throw new Error('Missing Telegram delivery part.')
      const attribution =
        request.source.bindingId && !(bot.role === 'agent' && bot.agentId === author.id)
          ? `${author.name.replace(/[\r\n]+/g, ' ').slice(0, 100)}: `
          : ''
      transportStarted = true
      const externalId = await client.sendMessage(
        token,
        this.destination(request.source, attribution + content),
        this.abort.signal
      )
      if (!/^\d+$/.test(externalId) || externalId === '0') {
        this.deliveries.update(job, 'uncertain', uncertainDelivery)
        return
      }
      this.deliveries.acceptPart(job, request, bot.id, externalId)
    } catch (error) {
      if (!(error instanceof TelegramApiError) || error.kind === 'unknown') {
        this.deliveries.update(
          job,
          transportStarted ? 'uncertain' : 'failed',
          transportStarted ? uncertainDelivery : changedRoute
        )
        return
      }
      if (error.kind === 'invalid_token') registry.invalidate(bot, error)
      if (error.kind === 'rate_limited') {
        this.deliveries.update(job, 'rate_limited', telegramConnectionIssue(error, this.deps.now()))
        return
      }
      const moved = error.options.migratedTo
      const group = request.source.bindingId ? this.deps.groups.get(request.source.bindingId) : null
      if (
        group?.revision === request.source.bindingRevision &&
        error.options.reason === 'membership' &&
        this.deps.registry.current(bot) &&
        this.eligibleSpeaker(request, bot, job.groupBotGeneration) &&
        this.deps.groups.setChatMembership(request.source.chatId, bot.id, 'cannot_send')
      )
        this.deps.changed()
      if (
        moved &&
        request.source.bindingId &&
        this.deps.groups.flagChat(request.source.chatId, {
          code: 'group_unavailable',
          message: 'This Telegram group moved. Confirm the new group binding in Cowoo Desktop.'
        })
      )
        this.deps.changed()
      const route = policy.route(request)
      if (
        !moved &&
        bot.id !== request.source.botId &&
        request.source.bindingId &&
        route &&
        (error.kind === 'invalid_token' ||
          (error.kind === 'rejected' && !['topic', 'reply'].includes(error.options.reason ?? '')))
      ) {
        job.delivery = { ...job.delivery, sendingBotId: route.bot.id }
        job.botGeneration = route.bot.generation
        job.groupBotGeneration = request.groupBotGeneration
        this.deliveries.update(job, 'pending', null)
        return
      }
      this.deliveries.update(
        job,
        'failed',
        error.kind === 'invalid_token'
          ? telegramConnectionIssue(error, this.deps.now())
          : {
              code:
                error.options.reason === 'topic'
                  ? 'topic_unavailable'
                  : moved
                    ? 'group_unavailable'
                    : 'reply_rejected',
              message: 'Telegram rejected the reply to its original destination.'
            }
      )
    }
  }

  private destination(source: TelegramPosition, text: string) {
    return {
      chatId: source.chatId,
      text,
      replyToMessageId: source.messageId,
      ...(source.topic === 'topic' && source.messageThreadId
        ? { messageThreadId: source.messageThreadId }
        : {})
    }
  }
}
