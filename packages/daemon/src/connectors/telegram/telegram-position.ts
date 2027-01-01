import type { TelegramChat, TelegramIncomingMessage } from '@cowoo/connector'
import { parseThreadLink, type TelegramPosition } from '@cowoo/shared'
import type { TelegramBot } from './telegram-bot-store.js'
import type { TelegramGroup } from './telegram-group-store.js'

export function telegramCommand(text: string) {
  const matched = /^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(text.trim())
  return matched
    ? {
        name: matched[1]!.toLowerCase(),
        bot: matched[2]?.toLowerCase(),
        body: matched[3]?.trim() ?? ''
      }
    : null
}

type TelegramGroupCommand = NonNullable<ReturnType<typeof telegramCommand>> & {
  sharedProjectId?: string
}

export function telegramGroupCommand(text: string): TelegramGroupCommand | null {
  const direct = telegramCommand(text)
  if (direct) return direct
  const [link, trailingCommand, ...extra] = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!link || !trailingCommand || extra.length) return null
  const shared = telegramCommand(trailingCommand)
  if (shared?.name !== 'bind' || !shared.bot) return null
  const projectId = /^cowoo:\/\/projects\/([\w-]+)$/.exec(link)?.[1]
  if (projectId) {
    const selectedId = /^project:\s*([\w-]+)$/i.exec(shared.body)?.[1]
    return selectedId === projectId ? { ...shared, sharedProjectId: projectId } : null
  }
  return !shared.body && /^(cowoo:\/\/threads\/|cowoo-thread:)/.test(link)
    ? { ...shared, body: link }
    : null
}

export function telegramThreadLink(link: string): { projectId?: string; threadId: string } | null {
  const reference = parseThreadLink(link)
  if (reference) return reference
  const threadId = /^cowoo:\/\/threads\/([\w-]+)$/.exec(link)?.[1]
  return threadId ? { threadId } : null
}

export function telegramBotMention(
  { text, entities }: Pick<TelegramIncomingMessage, 'text' | 'entities'>,
  isKnownBot: (username: string) => boolean
) {
  if (!text || !entities) return null
  let target: { bot: string; offset: number; end: number } | undefined
  for (const { type, offset, length } of entities) {
    if (type !== 'mention' || (target && target.offset <= offset)) continue
    const end = offset + length
    if (end > text.length || /[A-Za-z0-9_]/.test(text.charAt(end))) continue
    const username = /^@([A-Za-z0-9_]+)$/.exec(text.slice(offset, end))?.[1]?.toLowerCase()
    if (username && isKnownBot(username)) target = { bot: username, offset, end }
  }
  if (!target) return null
  const before = text.slice(0, target.offset)
  const after = text.slice(target.end)
  return {
    bot: target.bot,
    body: (before + after).trim(),
    leading: !before.trim() && /^\s/.test(after)
  }
}

export function telegramTopic(
  message: TelegramIncomingMessage,
  forum: boolean
): TelegramPosition['topic'] | null {
  if (!forum) return message.is_topic_message ? null : 'chat'
  if (message.general_forum_topic_hidden || message.general_forum_topic_unhidden) return 'general'
  if (message.message_thread_id === '1') return 'general'
  if (!message.message_thread_id) return message.is_topic_message ? null : 'general'
  return message.is_topic_message ? 'topic' : null
}

export function telegramTopicKey(
  position: Pick<TelegramPosition, 'topic' | 'messageThreadId'>
): string {
  return position.topic === 'topic' ? `topic:${position.messageThreadId}` : position.topic
}

function telegramGroupPath(chat: TelegramChat): string | null {
  if (chat.type !== 'supergroup') return null
  if (chat.username) return chat.username
  return /^-100\d+$/.test(chat.id) ? `c/${chat.id.slice(4)}` : null
}

export function telegramTopicUrl(chat: TelegramChat, key: string): string | null {
  const path = telegramGroupPath(chat)
  if (!path) return null
  if (key === 'general') return `https://t.me/${path}/1`
  if (key === 'chat') return chat.username ? `https://t.me/${path}` : null
  const topicId = /^topic:([1-9]\d*)$/.exec(key)?.[1]
  return topicId ? `https://t.me/${path}/${topicId}` : null
}

export function telegramPosition(
  bot: TelegramBot,
  message: TelegramIncomingMessage,
  group: TelegramGroup | null,
  topic: TelegramPosition['topic'],
  title: string | null
): TelegramPosition {
  const chat = message.chat
  if (chat.type === 'channel') throw new Error('Telegram channels are outside the chat connector.')
  const path = telegramGroupPath(chat)
  const topicPath = topic === 'topic' ? `${message.message_thread_id}/` : ''
  return {
    botId: bot.id,
    botUsername: bot.username,
    chatId: chat.id,
    chatTitle: chat.title || null,
    chatType: chat.type,
    messageId: message.message_id,
    messageThreadId: topic === 'chat' ? null : (message.message_thread_id ?? null),
    topic,
    topicTitle: topic === 'general' ? 'General' : title,
    bindingId: group?.id ?? null,
    bindingRevision: group?.revision ?? null,
    url: path ? `https://t.me/${path}/${topicPath}${message.message_id}` : null
  }
}

export function telegramRequestKey(
  source: Pick<TelegramPosition, 'chatType' | 'botId' | 'chatId' | 'messageId'>
): string {
  return JSON.stringify(
    source.chatType === 'private'
      ? ['private', source.botId, source.chatId, source.messageId]
      : ['group', source.chatId, source.messageId]
  )
}
