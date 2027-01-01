import type { TelegramIncomingMessage, TelegramUpdate } from '@cowoo/connector'
import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  isThreadArchived,
  type Agent,
  type TelegramPerson,
  type TelegramPosition
} from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import { WOO_STORAGE_PROJECT_ID } from '../../woo/woo-identity.js'
import { telegramPerson, type TelegramBot, type TelegramBotStore } from './telegram-bot-store.js'
import type { TelegramGroupControls } from './telegram-group-controls.js'
import {
  groupChat,
  membershipStatus,
  type TelegramGroup,
  type TelegramGroupStore
} from './telegram-group-store.js'
import { TelegramConnectorError } from './telegram-issues.js'
import type { TelegramOutbox } from './telegram-outbox.js'
import type { TelegramPairingService } from './telegram-pairing-service.js'
import {
  telegramBotMention,
  telegramCommand,
  telegramGroupCommand,
  telegramPosition,
  telegramTopic,
  telegramTopicKey
} from './telegram-position.js'
import type { TelegramRequestPolicy } from './telegram-request-policy.js'
import type { TelegramRequestRouter } from './telegram-request-router.js'
import type { TelegramRequestStore } from './telegram-request-store.js'
import type { TelegramTopicBinding } from './telegram-topic-binding.js'

export class TelegramInboundHandler {
  constructor(
    private readonly deps: {
      bots: TelegramBotStore
      groups: TelegramGroupStore
      requests: TelegramRequestStore
      repository: ProjectRepository
      controls: TelegramGroupControls
      topicBinding: TelegramTopicBinding
      pairing: TelegramPairingService
      policy: TelegramRequestPolicy
      router: TelegramRequestRouter
      engineEnabled: (engine: Agent['engine']) => boolean
      changed: () => void
      notice: TelegramOutbox['notice']
    }
  ) {}

  receive(
    bot: TelegramBot,
    update: TelegramUpdate,
    signal: AbortSignal
  ): boolean | Promise<boolean> {
    const { groups } = this.deps
    const membership = update.membership
    if (membership && membership.new_chat_member.user.id === bot.telegramBotId) {
      if (
        groups.setChatMembership(
          membership.chat.id,
          bot.id,
          membershipStatus(membership.new_chat_member)
        )
      )
        this.deps.changed()
    }
    const message = update.message
    if (!message) return false
    if (message.chat.type === 'private') {
      this.receivePrivate(bot, message)
      return false
    }
    return this.receiveGroup(bot, message, signal)
  }

  private receivePrivate(bot: TelegramBot, message: TelegramIncomingMessage): void {
    const person = this.sender(message)
    if (
      !person ||
      person.userId !== message.chat.id ||
      message.is_topic_message ||
      message.message_thread_id
    )
      return
    const { bots } = this.deps
    const body = message.text?.trim() ?? ''
    const cmd = telegramCommand(body)
    const addressed = !cmd?.bot || cmd.bot === bot.username.toLowerCase()
    if (cmd?.name === 'start') {
      if (addressed && cmd.body.startsWith('pair_'))
        this.deps.pairing.acceptPairing(bot, cmd.body, person)
      return
    }
    if (cmd?.name === 'approve' || cmd?.name === 'bind') return
    if (cmd?.name === 'fullaccess' && !addressed) return
    const text = cmd?.name === 'fullaccess' ? cmd.body : body
    if (!text) return
    const owner = bots.owner()
    if (owner.person?.userId !== person.userId) return
    if (bot.role === 'agent' && !bot.privateChatEnabled) return
    const source = telegramPosition(bot, message, null, 'chat', null)
    const target =
      bot.role === 'woo'
        ? { agent: { id: WOO_AGENT_ID, name: 'Woo' }, projectId: WOO_STORAGE_PROJECT_ID }
        : this.deps.policy.memberTarget(bot)
    if (!target) {
      this.deps.notice(bot, source, 'Select an available project for this bot in Cowoo Desktop.')
      return
    }
    const quote = this.quoted(bot, message, source)
    this.deps.router.enqueue({
      bot,
      source,
      person,
      text,
      projectId: target.projectId,
      agent: target.agent,
      owner: true,
      ownerRevision: owner.revision,
      groupBotGeneration: null,
      grantId: null,
      quotedMessageId: quote?.messageId ?? null,
      threadId: bot.role === 'woo' ? WOO_THREAD_ID : null
    })
  }

  private receiveGroup(
    bot: TelegramBot,
    message: TelegramIncomingMessage,
    signal: AbortSignal
  ): boolean | Promise<boolean> {
    const { groups, bots, controls, topicBinding } = this.deps
    if (!groupChat(message.chat)) return false
    const person = this.sender(message)
    const owner = bots.owner()
    const isOwner = Boolean(person && person.userId === owner.person?.userId)
    const command = telegramGroupCommand(message.text ?? '')
    const username = bot.username.toLowerCase()
    const addressed = command?.bot === username
    if (
      addressed &&
      person &&
      isOwner &&
      (command.name === 'start' || (command.name === 'bind' && command.body.startsWith('bind_')))
    ) {
      return (
        command.body.startsWith('bind_') &&
        controls.acceptBinding(bot, command.body, person, message.chat)
      )
    }
    if (this.handleMigration(message)) return false
    const mention = command
      ? null
      : telegramBotMention(message, (name) => bots.hasBotUsername(name))
    if (mention && mention.bot !== username) return false
    const topic = telegramTopic(message, message.chat.is_forum === true)
    if (groups.setChat(message.chat)) this.deps.changed()
    if (!topic) return false
    const draft = telegramPosition(bot, message, null, topic, null)
    const key = telegramTopicKey(draft)
    const group = groups.forPosition(message.chat.id, key)
    const previous = group && groups.topic(group, key)
    if (group && this.handleTopicEvent(group, key, previous, message)) return false
    const source = telegramPosition(bot, message, group, topic, previous?.title ?? null)
    if (
      !person ||
      !owner.person ||
      (group && message.date * 1000 + 999 < group.boundAt) ||
      (command?.bot && !addressed)
    )
      return false
    const bindingMessage = { message, ownerRevision: owner.revision, signal }
    if (isOwner) {
      const binding = topicBinding.handleMessage(bot, message.chat, source, {
        ...bindingMessage,
        command,
        mention
      })
      if (binding) return binding
    }
    if (addressed && command.name === 'bind') return false
    if (!group) {
      if (isOwner && addressed && command.name === 'cowoo')
        this.deps.notice(
          bot,
          source,
          `Link this Telegram location with /bind@${bot.username} project:<project name or ID> or a Cowoo thread link.`
        )
      return false
    }
    const configured = groups.configuredBot(group.id, bot.id)
    const guideForUnassignedMention =
      isOwner && mention && !group.positionKey && !previous?.threadId
    if (group.issue?.code === 'group_unavailable') return false
    if (
      !configured?.enabled ||
      configured.membership !== 'member' ||
      !controls.belongsToProject(bot, group.projectId)
    )
      return guideForUnassignedMention ? topicBinding.guide(bot, source, bindingMessage) : false
    if (previous?.closed) {
      if (
        isOwner &&
        (addressed || mention) &&
        groups.flagGroup(group, {
          code: 'topic_unavailable',
          message: 'The requested Telegram topic is closed or hidden.'
        })
      )
        this.deps.changed()
      return false
    }
    if (addressed && command.name === 'join') {
      return !isOwner && controls.requestJoin(group, person, source)
    }
    if (addressed && command.name === 'approve') {
      return (
        isOwner &&
        !command.body &&
        this.approveJoinReply(bot, source, message.reply_to_message?.message_id)
      )
    }
    const taskCommand =
      addressed && (command.name === 'cowoo' || (isOwner && command.name === 'fullaccess'))
    const quote = this.quoted(bot, message, source)
    const text = taskCommand
      ? command.body
      : (mention?.body ?? (!command && quote ? message.text?.trim() : undefined))
    if (!text && !mention) return false
    const grantId = isOwner ? null : groups.access.grantId(group.id, person.userId)
    if (!isOwner && !grantId) {
      if (!mention || !controls.requestJoin(group, person, source)) return false
      this.deps.notice(
        bot,
        source,
        'Group access request submitted. Send your task again after approval.'
      )
      return true
    }
    if (!text || groups.access.isJoinSource(source)) return false
    const agent =
      bot.role === 'woo'
        ? controls.groupAgent(group).agent
        : controls.availableAgents(group.projectId).find(({ id }) => id === bot.agentId)
    if (!agent || !this.deps.engineEnabled(agent.engine)) {
      if (guideForUnassignedMention) return topicBinding.guide(bot, source, bindingMessage)
      this.deps.notice(bot, source, 'Add an available project member in Cowoo Desktop first.')
      return false
    }
    if (previous?.threadId) {
      const thread = this.deps.repository.getThreadById(previous.threadId)
      if (thread && isThreadArchived(thread)) {
        this.deps.notice(bot, source, 'This task thread is archived in Cowoo Desktop.')
        return false
      }
    }
    return this.deps.router.enqueue({
      bot,
      source,
      person,
      text,
      agent,
      projectId: group.projectId,
      owner: isOwner,
      ownerRevision: owner.revision,
      grantId,
      groupBotGeneration: configured.generation,
      quotedMessageId: quote?.messageId ?? null,
      threadId: previous?.threadId ?? null
    })
  }

  private approveJoinReply(
    bot: TelegramBot,
    source: TelegramPosition,
    replyMessageId: string | undefined
  ): boolean {
    const { groups, controls, notice } = this.deps
    const requestId = replyMessageId && groups.access.pendingJoinForReply(source, replyMessageId)
    let approved = false
    if (requestId) {
      try {
        controls.decideJoin(requestId, true)
        approved = true
      } catch (error) {
        if (!(error instanceof TelegramConnectorError)) throw error
      }
    }
    notice(
      bot,
      source,
      approved ? 'Group access approved.' : 'No pending group access request matches this reply.'
    )
    return approved
  }

  private sender(message: TelegramIncomingMessage): TelegramPerson | null {
    if (
      !message.from ||
      message.from.is_bot ||
      message.sender_chat ||
      message.via_bot ||
      message.is_automatic_forward
    )
      return null
    return telegramPerson(message.from)
  }

  private quoted(bot: TelegramBot, message: TelegramIncomingMessage, source: TelegramPosition) {
    const parent = message.reply_to_message
    return parent?.from?.id === bot.telegramBotId
      ? this.deps.requests.quotedReply(source, bot.id, parent.message_id)
      : null
  }

  private handleMigration(message: TelegramIncomingMessage): boolean {
    if (!message.migrate_to_chat_id && !message.migrate_from_chat_id) return false
    const { groups } = this.deps
    const chatId = message.migrate_from_chat_id ?? message.chat.id
    if (
      groups.flagChat(chatId, {
        code: 'group_unavailable',
        message: 'This Telegram group moved. Bind the current group or topic again.'
      })
    )
      this.deps.changed()
    return true
  }

  private handleTopicEvent(
    group: TelegramGroup,
    key: string,
    previous: ReturnType<TelegramGroupStore['topic']>,
    message: TelegramIncomingMessage
  ): boolean {
    const closed = Boolean(message.forum_topic_closed || message.general_forum_topic_hidden)
    const reopened = Boolean(message.forum_topic_reopened || message.general_forum_topic_unhidden)
    const title = message.forum_topic_edited?.name || message.forum_topic_created?.name
    if (!closed && !reopened && !title) return false
    const next = {
      threadId: previous?.threadId ?? null,
      title: title || previous?.title || null,
      closed: closed || (!reopened && Boolean(previous?.closed))
    }
    this.deps.groups.saveTopic(group, key, next)
    this.deps.changed()
    return true
  }
}
