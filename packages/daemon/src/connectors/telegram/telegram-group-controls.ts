import { randomUUID } from 'node:crypto'
import type {
  Agent,
  TelegramPerson,
  TelegramPosition,
  TelegramStartBindingInputSchema,
  TelegramUpdateBindingBotInputSchema,
  TelegramUpdateBindingInputSchema
} from '@cowoo/shared'
import type { infer as Infer } from 'zod'
import type { ProjectRepository } from '../../db/project-repository.js'
import { withTransaction } from '../../db/row-mappers.js'
import { WOO_STORAGE_PROJECT_ID } from '../../woo/woo-identity.js'
import type { TelegramBotRegistry, TelegramTransport } from './telegram-bot-registry.js'
import type { TelegramBot, TelegramBotStore } from './telegram-bot-store.js'
import {
  membershipStatus,
  type TelegramGroup,
  type TelegramGroupChat,
  type TelegramGroupStore
} from './telegram-group-store.js'
import { telegramError } from './telegram-issues.js'

import {
  telegramChallenge,
  telegramChallengeDigest,
  telegramChallengeLifetime
} from './telegram-challenge.js'

export class TelegramGroupControls {
  constructor(
    private readonly deps: {
      repository: ProjectRepository
      bots: TelegramBotStore
      groups: TelegramGroupStore
      registry: TelegramBotRegistry
      client: TelegramTransport
      now: () => number
      changed: () => void
      engineEnabled: (engine: Agent['engine']) => boolean
    }
  ) {}

  private get db() {
    return this.deps.bots.db
  }

  startBinding(input: Infer<typeof TelegramStartBindingInputSchema>): {
    requestId: string
    startGroupUrl: string
    bindCommand: string
  } {
    const { bots, groups, now } = this.deps
    const owner = bots.owner()
    if (!owner.person)
      throw telegramError('not_paired', 'Pair your Telegram account before connecting a group.')
    const bot = this.usableBot(input.botId)
    if (!this.activeProject(input.projectId))
      throw telegramError('project_unavailable', 'Select an active project.', 400)
    if (!this.belongsToProject(bot, input.projectId) || !bot.canJoinGroups) {
      throw telegramError('bot_unavailable', 'Select a bot that can join this project group.', 400)
    }
    this.validateFallback(input.projectId, input.fallbackAgentId)
    const requestId = randomUUID()
    const code = telegramChallenge('bind')
    groups.bindingRequests.insertRequest({
      id: requestId,
      projectId: input.projectId,
      botId: bot.id,
      status: 'waiting_for_group',
      bindingId: null,
      expiresAt: now() + telegramChallengeLifetime,
      issue: null,
      codeHash: telegramChallengeDigest(code),
      botGeneration: bot.generation,
      ownerRevision: owner.revision,
      fallbackAgentId: input.fallbackAgentId ?? null
    })
    this.deps.changed()
    return {
      requestId,
      startGroupUrl: `https://t.me/${bot.username}?startgroup=${code}`,
      bindCommand: `/bind@${bot.username} ${code}`
    }
  }

  acceptBinding(
    bot: TelegramBot,
    code: string,
    person: TelegramPerson,
    chat: TelegramGroupChat
  ): boolean {
    const { bots, groups, now } = this.deps
    const owner = bots.owner()
    if (owner.person?.userId !== person.userId) return false
    const result = withTransaction(this.db, () => {
      const request = groups.bindingRequests.requestByCode(telegramChallengeDigest(code))
      if (
        !request ||
        request.botId !== bot.id ||
        request.botGeneration !== bot.generation ||
        request.ownerRevision !== owner.revision ||
        request.expiresAt <= now() ||
        request.status !== 'waiting_for_group'
      )
        return null
      if (
        !this.activeProject(request.projectId) ||
        !this.belongsToProject(bot, request.projectId)
      ) {
        groups.bindingRequests.finishRequest(request.id, 'failed', null, {
          code: 'project_unavailable',
          message: 'The selected project or bot is unavailable.'
        })
        return 'failed'
      }
      const legacy = groups.forPosition(chat.id, '')
      const existing = chat.is_forum ? legacy : (groups.forPosition(chat.id, 'chat') ?? legacy)
      if (existing && existing.projectId !== request.projectId) {
        groups.bindingRequests.finishRequest(request.id, 'conflict', existing.id, {
          code: 'already_bound',
          message: 'This group is already bound to a different project.'
        })
        return 'conflict'
      }
      const id = existing?.id ?? randomUUID()
      if (!existing) {
        groups.insert({
          id,
          chat,
          positionKey: '',
          projectId: request.projectId,
          fallbackAgentId: request.fallbackAgentId,
          ownerRevision: owner.revision,
          revision: 1,
          boundAt: now(),
          issue: null
        })
        groups.setBot(id, bot.id, true, 'member')
      }
      if (!chat.is_forum) groups.restoreLegacyChat(chat.id)
      groups.bindingRequests.finishRequest(request.id, 'bound', id)
      return 'bound'
    })
    if (result) this.deps.changed()
    return result === 'bound'
  }

  cancelBinding(id: string): void {
    if (!this.deps.groups.bindingRequests.cancelRequest(id))
      throw telegramError('not_found', 'Pending group binding request not found.', 404)
    this.deps.changed()
  }

  activeProject(id: string) {
    if (
      id === WOO_STORAGE_PROJECT_ID ||
      !this.db.prepare('SELECT 1 FROM projects WHERE id = ? AND archived_at IS NULL').get(id)
    )
      return null
    return this.deps.repository.getProjectById(id)
  }

  availableAgents(projectId: string) {
    if (!this.activeProject(projectId)) return []
    return this.deps.repository.listProjectAgents(projectId)
  }

  belongsToProject(bot: TelegramBot, projectId: string): boolean {
    return (
      bot.role === 'woo' || this.availableAgents(projectId).some(({ id }) => id === bot.agentId)
    )
  }

  groupAgent(group: TelegramGroup) {
    const project = this.activeProject(group.projectId)
    const agents = project
      ? this.availableAgents(project.id).filter((agent) => this.deps.engineEnabled(agent.engine))
      : []
    const lead = agents.find(({ id }) => id === project?.managerAgentId)
    return {
      agent: lead ?? agents.find(({ id }) => id === group.fallbackAgentId) ?? agents[0] ?? null,
      needsFallbackAgent: !lead
    }
  }

  updateBinding(id: string, input: Infer<typeof TelegramUpdateBindingInputSchema>): void {
    const { bots, groups, now } = this.deps
    const binding = this.requireBinding(id, input.expectedRevision)
    const projectId = input.projectId ?? binding.projectId
    const moving = projectId !== binding.projectId
    if (!this.activeProject(projectId))
      throw telegramError('project_unavailable', 'Select an active project.', 400)
    if (moving && !input.confirmRebind)
      throw telegramError(
        'confirmation_required',
        'Confirm the new project for this Telegram group.'
      )
    if (moving && !bots.owner().person)
      throw telegramError('not_paired', 'Pair your Telegram account before rebinding a group.')
    const fallback =
      input.fallbackAgentId !== undefined
        ? input.fallbackAgentId
        : moving
          ? null
          : binding.fallbackAgentId
    this.validateFallback(projectId, fallback)
    withTransaction(this.db, () => {
      groups.setProject(binding, projectId, fallback, now(), bots.owner().revision)
      if (moving) {
        groups.access.clearAccess(id)
        groups.bindingRequests.resolveRebind(id, projectId)
        for (const configured of groups.bots(id)) {
          const bot = bots.get(configured.botId)
          if (bot && !this.belongsToProject(bot, projectId))
            groups.setBot(id, bot.id, false, configured.membership)
        }
      }
    })
    this.deps.changed()
  }

  deleteBinding(id: string, revision: number): void {
    this.requireBinding(id, revision)
    this.deps.groups.delete(id)
    this.deps.changed()
  }

  async updateGroupBot(
    bindingId: string,
    botId: string,
    input: Infer<typeof TelegramUpdateBindingBotInputSchema>
  ): Promise<void> {
    const { registry, groups } = this.deps
    const binding = this.requireBinding(bindingId, input.expectedRevision)
    const previous = groups.configuredBot(bindingId, botId)
    if (!input.enabled) {
      registry.require(botId)
      groups.setBot(bindingId, botId, false, previous?.membership ?? 'unknown')
    } else {
      const bot = this.usableBot(botId)
      if (
        binding.issue?.code === 'group_unavailable' ||
        !this.belongsToProject(bot, binding.projectId)
      ) {
        throw telegramError('bot_unavailable', 'This bot is unavailable for the bound project.')
      }
      const membership = await this.checkBotMembership(bot, binding.chat.id)
      this.requireBinding(bindingId, input.expectedRevision)
      const current = groups.configuredBot(bindingId, botId)
      if (
        current?.generation !== previous?.generation ||
        !registry.current(bot) ||
        !this.belongsToProject(bot, binding.projectId)
      ) {
        throw telegramError('binding_changed', 'The bot or group changed. Reload it and try again.')
      }
      groups.setBot(bindingId, botId, membership === 'member', membership)
      if (membership !== 'member') {
        this.deps.changed()
        throw telegramError(
          'bot_not_in_group',
          'The bot needs permission to send messages in this group.'
        )
      }
    }
    this.deps.changed()
  }

  requestJoin(binding: TelegramGroup, person: TelegramPerson, source: TelegramPosition): boolean {
    if (!this.activeProject(binding.projectId)) return false
    const inserted = this.deps.groups.access.insertJoin({
      id: randomUUID(),
      bindingId: binding.id,
      requester: person,
      source,
      status: 'pending',
      createdAt: this.deps.now()
    })
    if (inserted) this.deps.changed()
    return inserted
  }

  async checkBotMembership(bot: TelegramBot, chatId: string, signal?: AbortSignal) {
    const { registry, client } = this.deps
    const token = await registry.decrypt(bot)
    try {
      return membershipStatus(await client.getChatMember(token, chatId, bot.telegramBotId, signal))
    } catch {
      throw telegramError(
        'bot_not_in_group',
        'Add the bot to the group and check its permissions before enabling it.'
      )
    }
  }

  decideJoin(id: string, approve: boolean): void {
    const { groups } = this.deps
    const request = groups.access.joinRequest(id)
    if (!request || request.status !== 'pending')
      throw telegramError('not_found', 'Pending group access request not found.', 404)
    const binding = this.requireBinding(
      request.bindingId,
      request.source.bindingRevision ?? undefined
    )
    if (
      !this.deps.bots.owner().person ||
      binding.issue?.code === 'group_unavailable' ||
      !this.activeProject(binding.projectId)
    ) {
      throw telegramError('binding_changed', 'This Telegram group is no longer available.')
    }
    withTransaction(this.db, () => groups.access.decideJoin(request, approve, this.deps.now()))
    this.deps.changed()
  }

  revokeGrant(bindingId: string, userId: string): void {
    this.requireBinding(bindingId)
    withTransaction(this.db, () => this.deps.groups.access.revoke(bindingId, userId))
    this.deps.changed()
  }

  private requireBinding(id: string, revision?: number): TelegramGroup {
    const binding = this.deps.groups.get(id)
    if (!binding) throw telegramError('not_found', 'Telegram group binding not found.', 404)
    if (revision !== undefined && binding.revision !== revision) {
      throw telegramError(
        'binding_changed',
        'The Telegram group binding changed. Reload it and try again.'
      )
    }
    return binding
  }

  private validateFallback(projectId: string, fallbackAgentId?: string | null): void {
    if (
      fallbackAgentId &&
      !this.availableAgents(projectId).some(({ id }) => id === fallbackAgentId)
    ) {
      throw telegramError('agent_unavailable', 'Select an available member of this project.', 400)
    }
  }

  private usableBot(id: string): TelegramBot {
    const bot = this.deps.registry.require(id)
    if (!this.deps.registry.isUsable(bot))
      throw telegramError(
        'bot_unavailable',
        'Enable the Telegram bot and resolve its connection issue.'
      )
    return bot
  }
}
