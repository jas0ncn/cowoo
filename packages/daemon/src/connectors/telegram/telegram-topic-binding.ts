import type { TelegramIncomingMessage } from '@cowoo/connector'
import { randomUUID } from 'node:crypto'
import { isThreadArchived, type Project, type TelegramPosition } from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import { withTransaction } from '../../db/row-mappers.js'
import { WOO_STORAGE_PROJECT_ID } from '../../woo/woo-identity.js'
import { isHiddenThread } from '../connector-native-group-visibility.js'
import type { TelegramBotRegistry } from './telegram-bot-registry.js'
import type { TelegramBot, TelegramBotStore } from './telegram-bot-store.js'
import type { TelegramBindingPromptLocation } from './telegram-binding-prompt-store.js'
import type { TelegramGroupControls } from './telegram-group-controls.js'
import {
  isTelegramGroupThread,
  type TelegramGroupChat,
  type TelegramGroupStore
} from './telegram-group-store.js'
import { TelegramConnectorError, telegramError } from './telegram-issues.js'
import type { TelegramOutbox } from './telegram-outbox.js'
import {
  telegramThreadLink,
  telegramTopicKey,
  type telegramBotMention,
  type telegramGroupCommand
} from './telegram-position.js'

interface OwnerBindingMessage {
  message: TelegramIncomingMessage
  ownerRevision: number
  signal: AbortSignal
}

interface TelegramBindingTarget {
  body: string
  promptId?: string
  sharedProjectId?: string
}

const promptRepeatDelay = 60_000
const bindingPrompt =
  'In Cowoo, open the thread, choose ⋯ → Copy thread link, then reply here with the link.'

export class TelegramTopicBinding {
  constructor(
    private readonly deps: {
      groups: TelegramGroupStore
      bots: TelegramBotStore
      registry: TelegramBotRegistry
      controls: TelegramGroupControls
      repository: ProjectRepository
      now: () => number
      changed: () => void
      notice: TelegramOutbox['notice']
    }
  ) {}

  handleMessage(
    bot: TelegramBot,
    chat: TelegramGroupChat,
    source: TelegramPosition,
    input: OwnerBindingMessage & {
      command: ReturnType<typeof telegramGroupCommand>
      mention: ReturnType<typeof telegramBotMention>
    }
  ): Promise<boolean> | null {
    const { command, mention, message } = input
    if (command?.name === 'bind' && command.bot === bot.username.toLowerCase())
      return command.body
        ? this.handleBinding(bot, chat, source, input, {
            body: command.body,
            sharedProjectId: command.sharedProjectId
          })
        : this.guide(bot, source, input)

    const body = message.text?.trim() ?? ''
    const parent = message.reply_to_message
    if (telegramThreadLink(body) && parent?.from?.is_bot && parent.from.id === bot.telegramBotId) {
      const location = this.promptLocation(bot, source, input.ownerRevision)
      if (this.deps.groups.bindingPrompts.get(location)?.messageId === parent.message_id)
        return this.handleBinding(bot, chat, source, input, { body, promptId: parent.message_id })
    }
    if (mention?.leading && telegramThreadLink(mention.body))
      return this.handleBinding(bot, chat, source, input, { body: mention.body })
    if (mention && (!mention.body || !source.bindingId)) return this.guide(bot, source, input)
    return null
  }

  async guide(
    bot: TelegramBot,
    source: TelegramPosition,
    input: OwnerBindingMessage
  ): Promise<boolean> {
    const { groups, now, notice } = this.deps
    const location = this.promptLocation(bot, source, input.ownerRevision)
    if (!bot.canJoinGroups || !this.isCurrent(bot, input)) return false
    try {
      this.requireFreePosition(location.chatId, location.positionKey)
      const previous = groups.bindingPrompts.get(location)
      if (previous && previous.sentAt + promptRepeatDelay > now()) return true

      const messageId = await notice(bot, source, bindingPrompt, { bindingCommand: true })
      if (!messageId || !/^[1-9]\d*$/.test(messageId) || !this.isCurrent(bot, input)) return false
      withTransaction(groups.db, () => {
        this.requireFreePosition(location.chatId, location.positionKey)
        groups.bindingPrompts.save(location, messageId, now())
      })
      return true
    } catch (error) {
      if (error instanceof TelegramConnectorError) return false
      throw error
    }
  }

  private promptLocation(
    bot: TelegramBot,
    source: TelegramPosition,
    ownerRevision: number
  ): TelegramBindingPromptLocation {
    return {
      chatId: source.chatId,
      positionKey: telegramTopicKey(source),
      botId: bot.id,
      botGeneration: bot.generation,
      ownerRevision
    }
  }

  private isCurrent(
    bot: TelegramBot,
    { message, ownerRevision, signal }: OwnerBindingMessage
  ): boolean {
    const owner = this.deps.bots.owner()
    return Boolean(
      !signal.aborted &&
      owner.person &&
      owner.person.userId === message.from?.id &&
      owner.revision === ownerRevision &&
      this.deps.registry.current(bot)
    )
  }

  private async handleBinding(
    bot: TelegramBot,
    chat: TelegramGroupChat,
    source: TelegramPosition,
    input: OwnerBindingMessage,
    target: TelegramBindingTarget
  ): Promise<boolean> {
    let text: string
    let accepted = true
    try {
      this.requireFreePosition(chat.id, telegramTopicKey(source))
      const membership = await this.deps.controls.checkBotMembership(bot, chat.id, input.signal)
      if (membership !== 'member')
        throw telegramError(
          'bot_not_in_group',
          'Add this bot to the group with permission to send messages.'
        )
      text = this.bind(bot, chat, source, input, target)
    } catch (error) {
      if (input.signal.aborted) return false
      if (!(error instanceof TelegramConnectorError)) throw error
      text = error.issue.message
      accepted = false
    }
    void this.deps.notice(bot, source, text, { bindingCommand: true })
    return accepted
  }

  private bind(
    bot: TelegramBot,
    chat: TelegramGroupChat,
    source: TelegramPosition,
    input: OwnerBindingMessage,
    { body, promptId, sharedProjectId }: TelegramBindingTarget
  ): string {
    const { groups, controls, changed, now } = this.deps
    const key = telegramTopicKey(source)
    const result = withTransaction(groups.db, () => {
      if (!this.isCurrent(bot, input))
        throw telegramError(
          'binding_changed',
          'The bot or paired account changed. Send the command again.'
        )
      const previous = this.requireFreePosition(chat.id, key)
      const location = this.promptLocation(bot, source, input.ownerRevision)
      if (promptId && groups.bindingPrompts.get(location)?.messageId !== promptId)
        throw telegramError(
          'binding_changed',
          'Request a new Cowoo thread link prompt in this location.'
        )
      const projectSelector = sharedProjectId ?? /^project:\s*(.*)$/i.exec(body)?.[1]
      const thread = projectSelector === undefined ? this.resolveThread(body) : null
      const projectId = sharedProjectId ?? thread?.projectId
      const project = projectId
        ? controls.activeProject(projectId)
        : this.resolveProject(projectSelector ?? '')
      if (!project) throw telegramError('project_unavailable', 'Choose an active Cowoo project.')
      if (!bot.canJoinGroups || !controls.belongsToProject(bot, project.id))
        throw telegramError(
          'bot_unavailable',
          'This bot is unavailable for the selected Cowoo project.'
        )
      const binding = {
        id: randomUUID(),
        chat,
        positionKey: key,
        projectId: project.id,
        revision: 1,
        ownerRevision: input.ownerRevision,
        boundAt: Math.min(input.message.date * 1000, now()),
        fallbackAgentId: null,
        issue: null
      }
      groups.insert(binding)
      groups.setBot(binding.id, bot.id, true, 'member')
      groups.saveTopic(binding, key, {
        threadId: thread?.id ?? null,
        title: previous?.title ?? null,
        closed: false
      })
      return { thread, project }
    })
    changed()
    const position = key === 'chat' ? 'group' : 'topic'
    return result.thread
      ? `This Telegram ${position} is now linked to “${displayName(result.thread.title)}”.`
      : `This Telegram ${position} is linked to “${displayName(result.project.name)}”. Send a task to @${bot.username} to create its Cowoo thread.`
  }

  private requireFreePosition(chatId: string, key: string) {
    const { groups } = this.deps
    const current = groups.forPosition(chatId, key)
    const topic = current && groups.topic(current, key)
    if (groups.listChat(chatId).some(({ issue }) => issue?.code === 'group_unavailable'))
      throw telegramError(
        'group_unavailable',
        'This Telegram group is unavailable. Use the current group.'
      )
    if (current?.positionKey || topic?.threadId)
      throw telegramError(
        'already_bound',
        `This Telegram ${key === 'chat' ? 'group' : 'topic'} already has a Cowoo binding.`
      )
    if (topic?.closed)
      throw telegramError('topic_unavailable', 'Reopen this Telegram topic in Telegram first.')
    return topic
  }

  private resolveProject(value: string): Project {
    const { controls, groups } = this.deps
    const nameOrId = value.trim()
    const byId = controls.activeProject(nameOrId)
    if (byId) return byId
    const matches = groups.db
      .prepare(`SELECT id FROM projects
      WHERE name = ? COLLATE BINARY AND id <> ? AND archived_at IS NULL LIMIT 2`)
      .all(nameOrId, WOO_STORAGE_PROJECT_ID) as { id: string }[]
    if (matches.length > 1)
      throw telegramError(
        'invalid_request',
        'More than one active project has that name. Use its project ID.'
      )
    const project = matches[0] && controls.activeProject(matches[0].id)
    if (!project)
      throw telegramError('project_unavailable', 'No active Cowoo project matches that name or ID.')
    return project
  }

  private resolveThread(link: string) {
    const { groups, repository } = this.deps
    const ref = telegramThreadLink(link)
    if (!ref)
      throw telegramError(
        'invalid_request',
        'Paste a Cowoo thread link or use project:<project name or ID>.'
      )
    const thread = repository.getThreadById(ref.threadId)
    if (
      !thread ||
      (ref.projectId && thread.projectId !== ref.projectId) ||
      thread.directAgentId ||
      isThreadArchived(thread) ||
      isHiddenThread(groups.db, ref.threadId)
    )
      throw telegramError('not_found', 'Choose an active Cowoo task thread.')
    const otherConnector = groups.db
      .prepare(`SELECT 1 FROM connector_channel_bindings WHERE thread_id = ?
        UNION ALL SELECT 1 FROM connector_thread_links WHERE thread_id = ? LIMIT 1`)
      .get(thread.id, thread.id)
    if (isTelegramGroupThread(groups.db, thread.id) || otherConnector)
      throw telegramError('already_bound', 'This Cowoo thread already has a connector mapping.')
    return thread
  }
}

function displayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, 160)
}
