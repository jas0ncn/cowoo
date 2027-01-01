import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  TelegramApiError,
  type TelegramBotIdentity,
  type TelegramClient,
  type TelegramUpdate
} from '@cowoo/connector'
import {
  WOO_AGENT_ID,
  type TelegramCreateBotInputSchema,
  type TelegramUpdateBotInputSchema
} from '@cowoo/shared'
import type { infer as Infer } from 'zod'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import { WOO_STORAGE_PROJECT_ID } from '../../woo/woo-identity.js'
import type { ConnectorSecretStore } from '../connector-secret-store.js'
import { type TelegramBot, type TelegramBotStore, telegramPerson } from './telegram-bot-store.js'
import {
  TelegramConnectorError,
  telegramConnectionIssue,
  telegramError,
  telegramWebhookIssue
} from './telegram-issues.js'
import { sendTelegramReadReceipt } from './telegram-read-receipt.js'

export type TelegramTransport = Pick<
  TelegramClient,
  | 'getMe'
  | 'hasWebhook'
  | 'deleteWebhook'
  | 'getChatMember'
  | 'getUpdates'
  | 'sendMessage'
  | 'setMessageReaction'
>

const cursorIdleLimit = 6 * 86_400_000

export class TelegramBotRegistry {
  private readonly pollers = new Map<string, { controller: AbortController; job: Promise<void> }>()
  private readonly pollJobs = new Set<Promise<void>>()
  private disposed = false

  constructor(
    private readonly deps: {
      store: TelegramBotStore
      repository: ProjectRepository
      secretStore: ConnectorSecretStore
      client: TelegramTransport
      now: () => number
      changed: () => void
      onUpdate: (bot: TelegramBot, update: TelegramUpdate, signal: AbortSignal) => Promise<boolean>
      log?: DaemonLogWriter
    }
  ) {}

  start(): void {
    const { store, now } = this.deps
    store.pruneUpdates(now() - 8 * 86_400_000)
    for (const bot of store.list()) this.startBot(bot.id)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    for (const id of this.pollers.keys()) this.stopBot(id)
    await Promise.allSettled(this.pollJobs)
  }

  require(id: string): TelegramBot {
    const bot = this.deps.store.get(id)
    if (!bot) throw telegramError('not_found', 'Telegram bot not found.', 404)
    return bot
  }

  isUsable(bot: TelegramBot): boolean {
    return bot.enabled && !['disabled', 'invalid_token', 'webhook_conflict'].includes(bot.status)
  }

  current(bot: TelegramBot): TelegramBot | null {
    const current = this.deps.store.get(bot.id)
    return current?.generation === bot.generation && this.isUsable(current) ? current : null
  }

  async decrypt(bot: TelegramBot): Promise<string> {
    try {
      return await this.deps.secretStore.decrypt(bot.encryptedToken)
    } catch {
      throw new TelegramApiError('invalid_token')
    }
  }

  async create(input: Infer<typeof TelegramCreateBotInputSchema>): Promise<void> {
    const { store, secretStore } = this.deps
    const agentId = input.role === 'agent' ? input.agentId : null
    const defaultProjectId = input.role === 'agent' ? (input.defaultProjectId ?? null) : null
    this.validateAgentRoute(agentId, defaultProjectId)
    this.checkRole(input.role, agentId)
    const { identity, webhook } = await this.verify(input.token)
    const encryptedToken = await secretStore.encrypt(input.token)
    this.validateAgentRoute(agentId, defaultProjectId)
    if (store.list().some((bot) => bot.telegramBotId === identity.id)) {
      throw telegramError(
        'duplicate_bot',
        'This Telegram bot is already connected to another role.'
      )
    }
    this.checkRole(input.role, agentId)
    const id = randomUUID()
    store.insert(
      {
        id,
        role: input.role,
        agentId,
        defaultProjectId,
        encryptedToken,
        status: webhook ? 'webhook_conflict' : 'connecting',
        issue: webhook ? telegramWebhookIssue() : null
      },
      identity
    )
    this.deps.changed()
    this.startBot(id)
  }

  async update(id: string, input: Infer<typeof TelegramUpdateBotInputSchema>): Promise<void> {
    const { store, secretStore } = this.deps
    const bot = this.require(id)
    const defaultProjectId =
      input.defaultProjectId !== undefined ? input.defaultProjectId : bot.defaultProjectId
    this.validateAgentRoute(bot.agentId, defaultProjectId)
    if (input.privateChatEnabled !== undefined && bot.role !== 'woo') {
      throw telegramError(
        'invalid_request',
        'The legacy private chat field is accepted only for the Woo Bot.',
        400
      )
    }
    if (
      input.privateChatEnabled !== undefined &&
      input.enabled === undefined &&
      input.token === undefined &&
      input.defaultProjectId === undefined
    )
      return

    let identity: TelegramBotIdentity | undefined
    let encryptedToken = bot.encryptedToken
    let webhook = bot.status === 'webhook_conflict'
    if (input.token) {
      const verified = await this.verify(input.token)
      if (verified.identity.id !== bot.telegramBotId) {
        throw telegramError('bot_mismatch', 'This token belongs to a different Telegram bot.', 400)
      }
      identity = verified.identity
      webhook = verified.webhook
      encryptedToken = await secretStore.encrypt(input.token)
    }
    const live = this.require(id)
    if (live.generation !== bot.generation)
      throw telegramError(
        'binding_changed',
        'The bot configuration changed. Reload it and try again.'
      )
    this.validateAgentRoute(bot.agentId, defaultProjectId)
    const enabled = input.enabled ?? bot.enabled
    const status = !enabled
      ? 'disabled'
      : webhook
        ? 'webhook_conflict'
        : !input.token && live.status === 'invalid_token'
          ? 'invalid_token'
          : 'connecting'
    store.replace({
      ...live,
      enabled,
      defaultProjectId,
      encryptedToken,
      status,
      issue:
        status === 'webhook_conflict'
          ? telegramWebhookIssue()
          : status === 'invalid_token'
            ? live.issue
            : null,
      ...(identity && {
        username: identity.username,
        displayName: telegramPerson(identity).displayName,
        canJoinGroups: identity.can_join_groups !== false
      })
    })
    this.stopBot(id)
    this.deps.changed()
    this.startBot(id)
  }

  delete(id: string): void {
    this.require(id)
    this.stopBot(id)
    this.deps.store.delete(id)
    this.deps.changed()
  }

  async switchToPolling(id: string): Promise<void> {
    const bot = this.require(id)
    if (bot.status !== 'webhook_conflict') {
      throw telegramError(
        'confirmation_required',
        'Reload the bot before confirming a webhook change.'
      )
    }
    try {
      const token = await this.decrypt(bot)
      if (this.require(id).generation !== bot.generation) {
        throw telegramError('binding_changed', 'The bot configuration changed.')
      }
      await this.deps.client.deleteWebhook(token)
    } catch (error) {
      if (error instanceof TelegramConnectorError) throw error
      throw this.configurationError(error)
    }
    if (this.require(id).generation !== bot.generation)
      throw telegramError('binding_changed', 'The bot configuration changed.')
    this.setStatus(bot, bot.enabled ? 'connecting' : 'disabled', null)
    this.startBot(id)
  }

  invalidate(bot: TelegramBot, error: TelegramApiError): void {
    if (!this.current(bot)) return
    this.setStatus(bot, 'invalid_token', telegramConnectionIssue(error, this.deps.now()))
    this.stopBot(bot.id)
  }

  private checkRole(role: TelegramBot['role'], agentId: string | null): void {
    if (this.deps.store.list().some((bot) => bot.role === role && bot.agentId === agentId)) {
      throw telegramError('role_occupied', 'This role already has a Telegram bot.')
    }
  }

  private validateAgentRoute(agentId: string | null, projectId: string | null): void {
    if (!agentId && !projectId) return
    const { repository } = this.deps
    const agent = agentId && repository.getAgentById(agentId)
    if (!agent || agent.id === WOO_AGENT_ID || agent.archivedAt != null) {
      throw telegramError('agent_unavailable', 'Select an available project agent.', 400)
    }
    if (
      projectId &&
      (projectId === WOO_STORAGE_PROJECT_ID ||
        agent.scope !== 'global' ||
        !this.deps.store.db
          .prepare('SELECT 1 FROM projects WHERE id = ? AND archived_at IS NULL')
          .get(projectId) ||
        !repository.listProjectAgents(projectId).some(({ id }) => id === agentId))
    ) {
      throw telegramError(
        'project_unavailable',
        'Select an available project that includes this global agent.',
        400
      )
    }
  }

  private async verify(
    token: string
  ): Promise<{ identity: TelegramBotIdentity; webhook: boolean }> {
    try {
      const identity = await this.deps.client.getMe(token)
      return { identity, webhook: await this.deps.client.hasWebhook(token) }
    } catch (error) {
      throw this.configurationError(error)
    }
  }

  private configurationError(error: unknown): TelegramConnectorError {
    const issue = telegramConnectionIssue(error, this.deps.now())
    return new TelegramConnectorError(
      issue,
      issue.code === 'invalid_token' ? 400 : issue.code === 'rate_limited' ? 429 : 502
    )
  }

  private setStatus(
    bot: TelegramBot,
    status: TelegramBot['status'],
    issue: TelegramBot['issue']
  ): void {
    if (this.deps.store.setStatus(bot, status, issue)) this.deps.changed()
  }

  private stopBot(id: string): void {
    this.pollers.get(id)?.controller.abort()
    this.pollers.delete(id)
  }

  private startBot(id: string): void {
    const bot = this.deps.store.get(id)
    if (this.disposed || this.pollers.has(id) || !bot || !this.isUsable(bot)) return
    const controller = new AbortController()
    const job = this.poll(bot, controller.signal)
      .catch(() => {
        if (!controller.signal.aborted && this.current(bot)) {
          this.setStatus(bot, 'error', telegramConnectionIssue(undefined, this.deps.now()))
        }
      })
      .finally(() => {
        if (this.pollers.get(id)?.controller === controller) this.pollers.delete(id)
        this.pollJobs.delete(job)
      })
    this.pollJobs.add(job)
    this.pollers.set(id, { controller, job })
  }

  private async poll(bot: TelegramBot, signal: AbortSignal): Promise<void> {
    const { client, now, store, onUpdate, log } = this.deps
    let webhookChecked = false
    let backoff = 1000
    while (!signal.aborted && this.current(bot)) {
      try {
        const live = this.current(bot)!
        if (live.issue?.retryAt && live.issue.retryAt > now()) {
          await delay(live.issue.retryAt - now(), undefined, { signal, ref: false })
        }
        const token = await this.decrypt(live)
        if (signal.aborted || !this.current(live)) return
        if (!webhookChecked) {
          if (await client.hasWebhook(token, signal)) {
            if (!signal.aborted) this.setStatus(bot, 'webhook_conflict', telegramWebhookIssue())
            return
          }
          webhookChecked = true
        }
        const drain = async () => {
          for (const entry of store.pendingUpdates(bot.id)) {
            if (signal.aborted || !this.current(bot)) return
            const handled =
              entry.generation === bot.generation && (await onUpdate(bot, entry.update, signal))
            if (signal.aborted || !this.current(bot)) return
            store.finishUpdate(bot.id, entry.update.id)
            if (handled && entry.update.message)
              void sendTelegramReadReceipt(client, token, entry.update.message, signal, log)
          }
        }
        await drain()
        if (signal.aborted || !this.current(bot)) return
        const cursor = store.get(bot.id)!
        const offset = now() - cursor.cursorAt >= cursorIdleLimit ? 0 : cursor.offset
        const updates = await client.getUpdates(token, offset, signal)
        if (signal.aborted || !this.current(bot)) return
        store.persistUpdates(bot, updates, now())
        this.setStatus(bot, 'connected', null)
        await drain()
        backoff = 1000
        if (updates.length === 0) await delay(100, undefined, { signal, ref: false })
      } catch (error) {
        if (signal.aborted || !this.current(bot)) return
        const issue = telegramConnectionIssue(error, now())
        if (issue.code === 'invalid_token' || issue.code === 'webhook_conflict') {
          this.setStatus(bot, issue.code, issue)
          return
        }
        this.setStatus(bot, issue.code === 'rate_limited' ? 'rate_limited' : 'reconnecting', issue)
        await delay(Math.max(backoff, (issue.retryAt ?? 0) - now()), undefined, {
          signal,
          ref: false
        })
        backoff = Math.min(backoff * 2, 30_000)
      }
    }
  }
}
