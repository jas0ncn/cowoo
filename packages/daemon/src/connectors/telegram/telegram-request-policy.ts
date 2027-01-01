import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  agentPermissionModes,
  isThreadArchived,
  resolveThreadAgent,
  type Agent,
  type TelegramIssue,
  type Thread
} from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import { WOO_STORAGE_PROJECT_ID } from '../../woo/woo-identity.js'
import type { TelegramBotRegistry } from './telegram-bot-registry.js'
import type { TelegramBot, TelegramBotStore } from './telegram-bot-store.js'
import type { TelegramGroupControls } from './telegram-group-controls.js'
import type { TelegramGroup, TelegramGroupStore } from './telegram-group-store.js'
import { telegramTopicKey } from './telegram-position.js'
import type { TelegramRequest } from './telegram-request-store.js'

export const unavailableFullAccess: TelegramIssue = {
  code: 'full_access_unavailable',
  message: 'This sender or engine cannot use single-turn full access.'
}
export const unavailableRoute: TelegramIssue = {
  code: 'binding_changed',
  message: 'The Telegram bot, account, or conversation binding changed.'
}

export type RequestRoute = {
  bot: TelegramBot
  group: TelegramGroup | null
  agent: Agent | null
  thread: Thread | null
}

export class TelegramRequestPolicy {
  constructor(
    private readonly deps: {
      bots: TelegramBotStore
      groups: TelegramGroupStore
      registry: TelegramBotRegistry
      controls: TelegramGroupControls
      repository: ProjectRepository
      engineEnabled: (engine: Agent['engine']) => boolean
    }
  ) {}

  route(request: TelegramRequest): RequestRoute | null {
    const { bots, groups, registry, controls, repository } = this.deps
    const bot = bots.get(request.source.botId)
    const owner = bots.owner()
    if (
      !bot ||
      !registry.isUsable(bot) ||
      bot.generation !== request.botGeneration ||
      !owner.person ||
      owner.revision !== request.ownerRevision ||
      (request.owner && owner.person.userId !== request.requester.userId)
    )
      return null
    const thread = request.threadId ? repository.getThreadById(request.threadId) : null
    if (
      request.threadId &&
      (!thread || isThreadArchived(thread) || thread.projectId !== request.projectId)
    )
      return null

    if (request.source.chatType === 'private') {
      if (!request.owner || request.source.chatId !== owner.person.userId) return null
      if (bot.role === 'woo')
        return request.agentId === WOO_AGENT_ID &&
          request.projectId === WOO_STORAGE_PROJECT_ID &&
          thread?.id === WOO_THREAD_ID
          ? { bot, group: null, agent: null, thread }
          : null
      if (!bot.privateChatEnabled) return null
      const target = this.memberTarget(bot)
      return target?.projectId === request.projectId &&
        target.agent.id === request.agentId &&
        (!thread || thread.directAgentId === request.agentId)
        ? { bot, group: null, agent: target.agent, thread }
        : null
    }
    const key = telegramTopicKey(request.source)
    const group = groups.forPosition(request.source.chatId, key)
    const configured = group && groups.configuredBot(group.id, bot.id)
    if (
      !group ||
      group.issue?.code === 'group_unavailable' ||
      group.id !== request.source.bindingId ||
      group.revision !== request.source.bindingRevision ||
      group.projectId !== request.projectId ||
      !configured?.enabled ||
      configured.membership !== 'member' ||
      configured.generation !== request.groupBotGeneration ||
      !controls.belongsToProject(bot, group.projectId)
    )
      return null
    if (
      !request.owner &&
      (!request.grantId ||
        request.grantId !== groups.access.grantId(group.id, request.requester.userId))
    )
      return null
    if (Boolean(group.chat.is_forum) !== (request.source.topic !== 'chat')) return null
    const topic = groups.topic(group, key)
    if (topic?.closed || (request.threadId && topic?.threadId !== request.threadId)) return null
    const agent = controls.availableAgents(group.projectId).find(({ id }) => id === request.agentId)
    if (!agent || (bot.role === 'agent' && agent.id !== bot.agentId)) return null
    return { bot, group, agent, thread }
  }

  routeIssue(request: TelegramRequest): TelegramIssue {
    const group = request.source.bindingId && this.deps.groups.get(request.source.bindingId)
    if (
      group &&
      group.revision === request.source.bindingRevision &&
      this.deps.groups.topic(group, telegramTopicKey(request.source))?.closed
    ) {
      return {
        code: 'topic_unavailable',
        message: 'The original Telegram topic is closed or hidden.'
      }
    }
    return unavailableRoute
  }

  memberTarget(bot: TelegramBot) {
    const agent = bot.agentId && this.deps.repository.getAgentById(bot.agentId)
    if (!agent || agent.archivedAt != null) return null
    const projectId = agent.scope === 'global' ? bot.defaultProjectId : agent.projectId
    if (!projectId || !this.deps.controls.belongsToProject(bot, projectId)) return null
    return { agent, projectId }
  }

  supportsFullAccess(agent: Agent, threadId: string | null): boolean {
    const thread = threadId && this.deps.repository.getThreadById(threadId)
    const effective = thread ? resolveThreadAgent(agent, thread) : agent
    return (
      this.deps.engineEnabled(effective.engine) &&
      agentPermissionModes(effective.engine).includes('full-access')
    )
  }

  approvalValid(request: TelegramRequest, route: RequestRoute): boolean {
    if (
      !request.owner ||
      !route.group ||
      !route.agent ||
      !this.supportsFullAccess(route.agent, request.threadId)
    )
      return false
    return (
      route.bot.role !== 'woo' ||
      this.deps.controls.groupAgent(route.group).agent?.id === request.agentId
    )
  }
}
