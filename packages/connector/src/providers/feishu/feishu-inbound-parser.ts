import type {
  NormalizedInboundAttachment,
  NormalizedInboundMention,
  NormalizedInboundMessage
} from '../../connector-provider-adapter.js'

export interface FeishuRawMessageEvent {
  readonly sender?: {
    readonly sender_id?: {
      readonly open_id?: string
      readonly union_id?: string
    }
    readonly sender_type?: string
  }
  readonly message?: {
    readonly message_id?: string
    readonly root_id?: string
    readonly parent_id?: string
    readonly thread_id?: string
    readonly create_time?: string
    readonly chat_id?: string
    readonly chat_type?: string
    readonly message_type?: string
    readonly content?: string
    readonly mentions?: ReadonlyArray<{
      readonly key?: string
      readonly id?: {
        readonly open_id?: string
        readonly union_id?: string
      }
      readonly name?: string
    }>
  }
}

interface ParsedBody {
  readonly rawText: string
  readonly attachments: NormalizedInboundAttachment[]
}

function parsePostContent(parsed: Record<string, unknown>): ParsedBody {
  const attachments: NormalizedInboundAttachment[] = []
  const lines: string[] = []
  const localeBlock =
    (parsed.zh_cn as Record<string, unknown> | undefined) ??
    (parsed.en_us as Record<string, unknown> | undefined) ??
    parsed

  if (typeof localeBlock.title === 'string' && localeBlock.title.trim()) {
    lines.push(localeBlock.title.trim())
  }

  const contentRows = Array.isArray(localeBlock.content) ? localeBlock.content : []
  for (const row of contentRows) {
    if (!Array.isArray(row)) continue
    const parts: string[] = []
    for (const node of row) {
      if (!node || typeof node !== 'object') continue
      const elem = node as Record<string, unknown>
      if (elem.tag === 'text' && typeof elem.text === 'string') {
        parts.push(elem.text)
      } else if (elem.tag === 'a' && typeof elem.text === 'string') {
        parts.push(typeof elem.href === 'string' ? `[${elem.text}](${elem.href})` : elem.text)
      } else if (elem.tag === 'at' && typeof elem.user_name === 'string') {
        parts.push(`@${elem.user_name}`)
      } else if (elem.tag === 'img' && typeof elem.image_key === 'string') {
        attachments.push({ kind: 'image', fileKey: elem.image_key })
      }
    }
    if (parts.length > 0) lines.push(parts.join(''))
  }

  return { rawText: lines.join('\n').trim(), attachments }
}

function parseMessageContent(messageType: string, rawContent: string): ParsedBody {
  if (!rawContent) return { rawText: '', attachments: [] }
  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown>
    if (messageType === 'text') {
      return {
        rawText: typeof parsed.text === 'string' ? parsed.text : '',
        attachments: []
      }
    }
    if (messageType === 'image' && typeof parsed.image_key === 'string') {
      return {
        rawText: '',
        attachments: [{ kind: 'image', fileKey: parsed.image_key }]
      }
    }
    if (messageType === 'file' && typeof parsed.file_key === 'string') {
      return {
        rawText: '',
        attachments: [
          {
            kind: 'file',
            fileKey: parsed.file_key,
            fileName: typeof parsed.file_name === 'string' ? parsed.file_name : undefined
          }
        ]
      }
    }
    if (messageType === 'post') {
      return parsePostContent(parsed)
    }
    if (typeof parsed.text === 'string') {
      return { rawText: parsed.text, attachments: [] }
    }
    return { rawText: '', attachments: [] }
  } catch {
    return { rawText: rawContent, attachments: [] }
  }
}

function stripFeishuMentionKeys(
  rawText: string,
  mentions: readonly NormalizedInboundMention[]
): string {
  let cleaned = rawText
  for (const mention of mentions) {
    if (mention.key) {
      cleaned = cleaned.split(mention.key).join('')
    }
  }
  return cleaned.replace(/[ \t]{2,}/g, ' ').trim()
}

export function normalizeFeishuMessageEvent(
  receivingBotId: string,
  event: FeishuRawMessageEvent
): NormalizedInboundMessage | null {
  const message = event.message
  if (!message?.message_id || !message.chat_id) return null

  const chatType = message.chat_type === 'p2p' ? 'p2p' : 'group'
  const rawSenderType = event.sender?.sender_type
  const senderType =
    rawSenderType === 'user'
      ? 'user'
      : rawSenderType === 'app' || rawSenderType === 'bot'
        ? 'bot'
        : 'unknown'

  const mentions: NormalizedInboundMention[] = (message.mentions ?? [])
    .filter((item) => Boolean(item.key))
    .map((item) => ({
      key: item.key!,
      openId: item.id?.open_id,
      name: item.name
    }))

  const { rawText, attachments } = parseMessageContent(
    message.message_type ?? 'text',
    message.content ?? ''
  )
  const text = stripFeishuMentionKeys(rawText, mentions)
  const parsedTime = Number(message.create_time)
  const createTimeMs = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : Date.now()

  return {
    provider: 'feishu',
    receivingBotId,
    messageId: message.message_id,
    chatId: message.chat_id,
    chatType,
    senderType,
    senderOpenId: event.sender?.sender_id?.open_id,
    senderUnionId: event.sender?.sender_id?.union_id,
    rootId: message.root_id || undefined,
    threadId: message.thread_id || undefined,
    text,
    rawText,
    mentions,
    attachments,
    createTimeMs
  }
}
