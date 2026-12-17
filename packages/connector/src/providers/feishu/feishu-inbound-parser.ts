import type {
  NormalizedInboundAttachment,
  NormalizedInboundMention,
  NormalizedInboundMessage
} from '../../connector-provider-adapter.js'
import { createFeishuMentionFormatter } from './feishu-mentions.js'

type FeishuMentionFormatter = ReturnType<typeof createFeishuMentionFormatter>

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

export interface ParsedFeishuMessageBody {
  readonly rawText: string
  readonly sharedChatId?: string
  readonly attachments: NormalizedInboundAttachment[]
}

const PARAGRAPH_BLOCK_PATTERN = /<p\b[^>]*>([\s\S]*?)<\/p>/gi

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _match
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _match
    })
    .replace(/&amp;/gi, '&')
}

function unwrapParagraphInner(inner: string): string {
  const normalized = inner
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href: string, label: string) => {
        const plainLabel = label.replace(/<[^>]+>/g, '').trim()
        return plainLabel && plainLabel !== href ? `[${plainLabel}](${href})` : href
      }
    )
    .replace(/<at\b[^>]*>([\s\S]*?)<\/at>/gi, '$1')
  return decodeHtmlEntities(normalized)
}

/**
 * Strictly unwraps Feishu rich-text `<p>...</p>` wrappers only when the entire string
 * consists exclusively of `<p>...</p>` blocks plus whitespace, leaving HTML discussions intact.
 */
export function unwrapParagraphWrappedText(input: string): string {
  if (!input || !/<p\b/i.test(input)) return input
  const paragraphs: string[] = []
  const remainder = input.replace(PARAGRAPH_BLOCK_PATTERN, (_match, inner: string) => {
    paragraphs.push(unwrapParagraphInner(inner))
    return ''
  })
  if (paragraphs.length === 0 || remainder.trim().length > 0) {
    return input
  }
  return paragraphs
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parsePostContent(
  parsed: Record<string, unknown>,
  sourceMessageId: string | undefined,
  mentions?: FeishuMentionFormatter
): ParsedFeishuMessageBody {
  const attachments: NormalizedInboundAttachment[] = []
  const lines: string[] = []
  const localeBlock =
    (parsed.zh_cn as Record<string, unknown> | undefined) ??
    (parsed.en_us as Record<string, unknown> | undefined) ??
    parsed

  if (typeof localeBlock.title === 'string' && localeBlock.title.trim()) {
    const title = unwrapParagraphWrappedText(localeBlock.title.trim())
    lines.push(mentions?.text(title) ?? title)
  }

  const contentRows = Array.isArray(localeBlock.content) ? localeBlock.content : []
  for (const row of contentRows) {
    if (!Array.isArray(row)) continue
    const parts: string[] = []
    for (const node of row) {
      if (!node || typeof node !== 'object') continue
      const elem = node as Record<string, unknown>
      if ((elem.tag === 'text' || elem.tag === 'md') && typeof elem.text === 'string') {
        const text = elem.tag === 'text' ? unwrapParagraphWrappedText(elem.text) : elem.text
        parts.push(mentions?.text(text) ?? text)
      } else if (elem.tag === 'code_block' && typeof elem.text === 'string') {
        const lang = typeof elem.language === 'string' ? elem.language.trim() : ''
        parts.push(`\n\`\`\`${lang}\n${elem.text}\n\`\`\`\n`)
      } else if (elem.tag === 'a' && typeof elem.text === 'string') {
        const label = unwrapParagraphWrappedText(elem.text)
        parts.push(typeof elem.href === 'string' ? `[${label}](${elem.href})` : label)
      } else if (elem.tag === 'at') {
        const userId = typeof elem.user_id === 'string' ? elem.user_id : ''
        const userName = typeof elem.user_name === 'string' ? elem.user_name : ''
        parts.push(mentions?.post(userId, userName) ?? (userName && `@${userName}`))
      } else if (elem.tag === 'img' && typeof elem.image_key === 'string') {
        attachments.push({ kind: 'image', fileKey: elem.image_key, sourceMessageId })
      } else if (elem.tag === 'media' && typeof elem.file_key === 'string') {
        attachments.push({
          kind: 'file',
          fileKey: elem.file_key,
          fileName: typeof elem.file_name === 'string' ? elem.file_name : undefined,
          sourceMessageId
        })
      } else if (elem.tag === 'emotion' && typeof elem.emoji_type === 'string') {
        parts.push(`[${elem.emoji_type}]`)
      }
    }
    const line = parts.join('').trim()
    if (line) lines.push(line)
  }

  return { rawText: lines.join('\n').trim(), attachments }
}

function extractInteractiveTexts(node: unknown, out: string[], depth = 0): void {
  if (!node || depth > 8) return
  if (typeof node === 'string') {
    const cleaned = unwrapParagraphWrappedText(node).trim()
    if (cleaned) out.push(cleaned)
    return
  }
  if (Array.isArray(node)) {
    for (const item of node) extractInteractiveTexts(item, out, depth + 1)
    return
  }
  if (typeof node !== 'object') return
  const obj = node as Record<string, unknown>
  if (typeof obj.title === 'string') {
    const title = unwrapParagraphWrappedText(obj.title).trim()
    if (title) out.push(title)
  } else if (obj.title && typeof obj.title === 'object') {
    extractInteractiveTexts(obj.title, out, depth + 1)
  }
  if (obj.header && typeof obj.header === 'object') {
    extractInteractiveTexts(obj.header, out, depth + 1)
  }
  if (typeof obj.content === 'string') {
    const cleaned = unwrapParagraphWrappedText(obj.content).trim()
    if (cleaned) out.push(cleaned)
  }
  if (typeof obj.text === 'string') {
    const cleaned = unwrapParagraphWrappedText(obj.text).trim()
    if (cleaned) out.push(cleaned)
  } else if (obj.text && typeof obj.text === 'object') {
    extractInteractiveTexts(obj.text, out, depth + 1)
  }
  if (obj.tag === 'table') extractInteractiveTableTexts(obj, out)
  if (Array.isArray(obj.elements)) {
    extractInteractiveTexts(obj.elements, out, depth + 1)
  }
  if (obj.body && typeof obj.body === 'object') {
    extractInteractiveTexts(obj.body, out, depth + 1)
  }
}

function extractInteractiveTableTexts(table: Record<string, unknown>, out: string[]): void {
  if (!Array.isArray(table.columns) || !Array.isArray(table.rows)) return
  const columns = table.columns.filter(
    (column): column is { name: string; display_name?: unknown } =>
      column && typeof column === 'object' && typeof column.name === 'string'
  )
  const addRow = (cells: unknown[]) => {
    const line = cells
      .map((cell) => (typeof cell === 'string' ? cell.trim() : ''))
      .join(' | ')
      .trim()
    if (line && cells.some((cell) => typeof cell === 'string' && cell.trim())) out.push(line)
  }
  addRow(columns.map((column) => column.display_name))
  for (const row of table.rows) {
    if (row && typeof row === 'object') addRow(columns.map(({ name }) => row[name]))
  }
}

export function formatSharedChat(chatId: string, name?: string): string {
  const title = name?.trim().replace(/\s+/g, ' ')
  return `[Shared chat]${title ? ` ${title}` : ''} (chat_id: ${chatId})`
}

function parseSharedChat(rawContent: string): ParsedFeishuMessageBody {
  try {
    const body = JSON.parse(rawContent) as { chat_id?: unknown } | null
    const sharedChatId = typeof body?.chat_id === 'string' ? body.chat_id.trim() : ''
    if (/^[\w-]+$/.test(sharedChatId)) {
      return { rawText: formatSharedChat(sharedChatId), sharedChatId, attachments: [] }
    }
  } catch {
    // Malformed cards should never surface raw JSON as a user instruction.
  }
  return { rawText: '[Shared chat]', attachments: [] }
}

export function parseFeishuMessageContent(
  messageType: string,
  rawContent: string,
  sourceMessageId?: string,
  mentions?: FeishuMentionFormatter
): ParsedFeishuMessageBody {
  if (messageType === 'merge_forward') {
    return { rawText: '', attachments: [] }
  }
  if (messageType === 'share_chat') return parseSharedChat(rawContent)
  if (!rawContent) return { rawText: '', attachments: [] }
  const formatText = (text: string) => {
    const unwrapped = unwrapParagraphWrappedText(text)
    return mentions ? mentions.text(unwrapped) : unwrapped
  }
  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown>
    if (messageType === 'text') {
      return {
        rawText: typeof parsed.text === 'string' ? formatText(parsed.text) : '',
        attachments: []
      }
    }
    if (messageType === 'image' && typeof parsed.image_key === 'string') {
      return {
        rawText: '',
        attachments: [{ kind: 'image', fileKey: parsed.image_key, sourceMessageId }]
      }
    }
    if (
      (messageType === 'file' || messageType === 'media' || messageType === 'audio') &&
      typeof parsed.file_key === 'string'
    ) {
      return {
        rawText: '',
        attachments: [
          {
            kind: 'file',
            fileKey: parsed.file_key,
            fileName: typeof parsed.file_name === 'string' ? parsed.file_name : undefined,
            sourceMessageId
          }
        ]
      }
    }
    if (messageType === 'post') {
      return parsePostContent(parsed, sourceMessageId, mentions)
    }
    if (messageType === 'interactive') {
      const parts: string[] = []
      extractInteractiveTexts(parsed, parts)
      const text = [...new Set(parts)].join('\n').trim()
      return { rawText: mentions ? mentions.text(text) : text, attachments: [] }
    }
    if (messageType === 'sticker') return { rawText: '[Sticker]', attachments: [] }
    if (messageType === 'share_user') return { rawText: '[Shared contact]', attachments: [] }
    if (typeof parsed.text === 'string') {
      return { rawText: formatText(parsed.text), attachments: [] }
    }
    return { rawText: '', attachments: [] }
  } catch {
    return { rawText: formatText(rawContent), attachments: [] }
  }
}

export function normalizeFeishuMessageEvent(
  receivingBotId: string,
  event: FeishuRawMessageEvent,
  botOpenId?: string | null
): NormalizedInboundMessage | null {
  const message = event.message
  if (!message?.message_id || !message.chat_id) return null

  const chatType = message.chat_type === 'p2p' ? 'p2p' : 'group'
  const messageType = message.message_type || 'text'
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

  const { rawText, attachments, sharedChatId } = parseFeishuMessageContent(
    messageType,
    message.content ?? '',
    message.message_id
  )
  const formatter = createFeishuMentionFormatter(mentions, botOpenId)
  const text = (
    messageType === 'post'
      ? parseFeishuMessageContent(messageType, message.content ?? '', message.message_id, formatter)
          .rawText
      : formatter.text(rawText)
  ).trim()
  const parsedTime = Number(message.create_time)
  const createTimeMs = Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : Date.now()

  return {
    provider: 'feishu',
    receivingBotId,
    messageId: message.message_id,
    chatId: message.chat_id,
    chatType,
    messageType,
    ...(sharedChatId && { sharedChatId }),
    senderType,
    senderOpenId: event.sender?.sender_id?.open_id,
    senderUnionId: event.sender?.sender_id?.union_id,
    rootId: message.root_id || undefined,
    parentId: message.parent_id || undefined,
    threadId: message.thread_id || undefined,
    text,
    rawText,
    mentions,
    attachments,
    createTimeMs
  }
}
