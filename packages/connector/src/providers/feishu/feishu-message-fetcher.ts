import type {
  BotCredentials,
  NormalizedInboundAttachment,
  ResolvedRemoteMessage
} from '../../connector-provider-adapter.js'
import { assertFeishuOk, type FeishuApiTransport } from './feishu-http-client.js'
import { parseFeishuMessageContent } from './feishu-inbound-parser.js'
import { resolveFeishuUserIdentityDetailed } from './feishu-scope-verifier.js'

export const MAX_MERGE_FORWARD_DEPTH = 5
export const MAX_MERGE_FORWARD_ITEMS = 50
const MAX_SENDER_NAME_LOOKUPS = 10

export interface FetchFeishuMessageOptions {
  readonly expectedChatId?: string
  readonly knownNamesById?: ReadonlyMap<string, string>
  readonly isContactApiSkipped?: (openId: string) => boolean
  readonly onContactApiError?: (openId: string, code: number | undefined) => void
  readonly onIdentityLearned?: (openId: string, name: string) => void
}

interface FeishuApiMessageSender {
  readonly id?: string
  readonly id_type?: string
  readonly sender_type?: string
  readonly sender_name?: string
}

interface FeishuApiMessageMention {
  readonly key?: string
  readonly id?: string | { readonly open_id?: string; readonly union_id?: string }
  readonly id_type?: string
  readonly name?: string
}

export interface FeishuApiMessageItem {
  readonly chat_id?: string
  readonly thread_id?: string
  readonly message_id?: string
  readonly upper_message_id?: string
  readonly msg_type?: string
  readonly create_time?: string
  readonly deleted?: boolean
  readonly sender?: FeishuApiMessageSender
  readonly mentions?: readonly FeishuApiMessageMention[]
  readonly body?: { readonly content?: string }
}

interface ExpansionState {
  readonly rootMessageId: string
  readonly lines: string[]
  readonly attachments: NormalizedInboundAttachment[]
  readonly visitedIds: Set<string>
  readonly senderLabels: Map<string, string>
  readonly fallbackIds: Set<string>
  readonly options?: FetchFeishuMessageOptions
  senderLookupsUsed: number
  itemCount: number
  truncated: boolean
}

function recordName(
  target: Map<string, string>,
  id: string | undefined,
  name: string | undefined,
  onLearned?: (id: string, name: string) => void,
  overwrite = false
): void {
  const cleanId = id?.trim()
  const cleanName = name?.trim()
  if (!cleanId || !cleanName) return
  if (overwrite || !target.has(cleanId)) target.set(cleanId, cleanName)
  onLearned?.(cleanId, cleanName)
}

function harvestMentionNames(
  items: readonly FeishuApiMessageItem[],
  target: Map<string, string>,
  onLearned?: (id: string, name: string) => void
): void {
  for (const item of items) {
    recordName(target, item.sender?.id, item.sender?.sender_name, onLearned, true)
    for (const m of item.mentions ?? []) {
      const id = typeof m.id === 'string' ? m.id : m.id?.open_id || m.id?.union_id
      recordName(target, id, m.name, onLearned)
    }
    if (item.msg_type !== 'post' || !item.body?.content) continue
    try {
      const parsed = JSON.parse(item.body.content) as Record<string, unknown>
      const block = (parsed.zh_cn ?? parsed.en_us ?? parsed) as Record<string, unknown>
      for (const row of Array.isArray(block.content) ? block.content : []) {
        if (!Array.isArray(row)) continue
        for (const node of row) {
          const elem = node as Record<string, unknown> | null
          if (
            elem?.tag === 'at' &&
            typeof elem.user_id === 'string' &&
            typeof elem.user_name === 'string'
          ) {
            recordName(target, elem.user_id, elem.user_name, onLearned)
          }
        }
      }
    } catch {
      // Ignore non-JSON post bodies.
    }
  }
}

/** Replaces Feishu `@_user_N` placeholders in a single whole-token pass so `@_user_1` never corrupts `@_user_10`. */
export function replaceFeishuMentionPlaceholders(
  text: string,
  mentions: readonly FeishuApiMessageMention[] | undefined
): string {
  if (!text || !mentions?.length) return text
  const nameByKey = new Map<string, string>()
  for (const m of mentions) {
    if (m.key?.trim() && m.name?.trim()) nameByKey.set(m.key.trim(), m.name.trim())
  }
  if (nameByKey.size === 0) return text
  return text.replace(/@_user_\d+/g, (token) => {
    const name = nameByKey.get(token)
    return name ? `@${name}` : token
  })
}

function buildCandidateMessageIds(
  rootMessageId: string,
  leafMessageId: string,
  ancestors: readonly string[]
): string[] {
  return [
    ...new Set([rootMessageId, leafMessageId, ...ancestors].map((s) => s.trim()).filter(Boolean))
  ]
}

function fallbackSenderLabel(sender?: FeishuApiMessageSender): string {
  if (!sender) return 'Unknown'
  if (sender.sender_type === 'app' || sender.sender_type === 'bot') return 'Bot'
  if (!sender.id) return 'User'
  return `User (${sender.id.length > 10 ? `${sender.id.slice(0, 10)}…` : sender.id})`
}

async function resolveSenderLabel(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  state: ExpansionState,
  sender?: FeishuApiMessageSender
): Promise<{ readonly label: string; readonly isFallback: boolean }> {
  const serverName = sender?.sender_name?.trim()
  if (serverName) {
    if (sender?.id) {
      state.senderLabels.set(sender.id, serverName)
      state.fallbackIds.delete(sender.id)
      state.options?.onIdentityLearned?.(sender.id, serverName)
    }
    return { label: serverName, isFallback: false }
  }
  if (!sender?.id || sender.sender_type !== 'user') {
    return { label: fallbackSenderLabel(sender), isFallback: true }
  }
  const cached = state.senderLabels.get(sender.id)
  if (cached) return { label: cached, isFallback: state.fallbackIds.has(sender.id) }

  let label = fallbackSenderLabel(sender)
  let isFallback = true
  const isOpenId = sender.id_type === 'open_id' || sender.id.startsWith('ou_')
  if (
    isOpenId &&
    !(state.options?.isContactApiSkipped?.(sender.id) ?? false) &&
    state.senderLookupsUsed < MAX_SENDER_NAME_LOOKUPS
  ) {
    state.senderLookupsUsed += 1
    const identity = await resolveFeishuUserIdentityDetailed(transport, credentials, sender.id)
    if (identity.displayName?.trim()) {
      label = identity.displayName.trim()
      isFallback = false
      state.options?.onIdentityLearned?.(sender.id, label)
    } else if (identity.errorCode !== undefined) {
      state.options?.onContactApiError?.(sender.id, identity.errorCode)
    }
  }
  state.senderLabels.set(sender.id, label)
  if (isFallback) state.fallbackIds.add(sender.id)
  return { label, isFallback }
}

function formatAttachmentLabels(attachments: readonly NormalizedInboundAttachment[]): string {
  return attachments
    .map((att) => (att.kind === 'image' ? '[Image]' : `[File: ${att.fileName ?? att.fileKey}]`))
    .join(' ')
}

async function expandChildren(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  parentId: string,
  childrenByParent: ReadonlyMap<string, readonly FeishuApiMessageItem[]>,
  depth: number,
  ancestors: readonly string[],
  state: ExpansionState
): Promise<void> {
  const children = (childrenByParent.get(parentId) ?? []).toSorted(
    (a, b) => (Number(a.create_time) || 0) - (Number(b.create_time) || 0)
  )
  const indent = '  '.repeat(depth)

  for (const child of children) {
    if (state.itemCount >= MAX_MERGE_FORWARD_ITEMS) {
      state.truncated = true
      return
    }
    const childId = child.message_id ?? ''
    if (childId && state.visitedIds.has(childId)) continue
    if (childId) state.visitedIds.add(childId)
    state.itemCount += 1

    const { label: senderLabel } = await resolveSenderLabel(
      transport,
      credentials,
      state,
      child.sender
    )
    if (child.deleted) {
      state.lines.push(`${indent}- **${senderLabel}**: [Recalled message]`)
      continue
    }

    const childType = child.msg_type || 'text'
    if (childType === 'merge_forward') {
      if (depth + 1 >= MAX_MERGE_FORWARD_DEPTH) {
        state.lines.push(
          `${indent}- **${senderLabel}**: [Nested merged forward omitted (max depth reached)]`
        )
        state.truncated = true
        continue
      }
      state.lines.push(`${indent}- **${senderLabel}**: [Merged and Forwarded Messages]`)
      const inlineChildren = childId ? childrenByParent.get(childId) : undefined
      if (inlineChildren?.length) {
        await expandChildren(
          transport,
          credentials,
          childId,
          childrenByParent,
          depth + 1,
          [childId, ...ancestors],
          state
        )
      } else {
        state.lines.push(`${indent}  - [Nested merged forward unavailable]`)
      }
      continue
    }

    const parsed = parseFeishuMessageContent(
      childType,
      child.body?.content ?? '',
      childId || undefined
    )
    const candidateMessageIds = buildCandidateMessageIds(state.rootMessageId, childId, ancestors)
    for (const att of parsed.attachments) state.attachments.push({ ...att, candidateMessageIds })
    const resolvedText = replaceFeishuMentionPlaceholders(parsed.rawText.trim(), child.mentions)
    const bodyText = [resolvedText, formatAttachmentLabels(parsed.attachments)]
      .filter(Boolean)
      .join(' ')
    state.lines.push(
      `${indent}- **${senderLabel}**: ${bodyText ? bodyText.replace(/\n/g, `\n${indent}  `) : `[${childType} message]`}`
    )
  }
}

export async function fetchFeishuMessageContent(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  messageId: string,
  options?: FetchFeishuMessageOptions
): Promise<ResolvedRemoteMessage | null> {
  const resp = await transport.requestJson<{ readonly items?: readonly FeishuApiMessageItem[] }>(
    credentials,
    {
      method: 'GET',
      path: `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`,
      query: { user_id_type: 'open_id', with_sender_name: 'true' }
    }
  )
  const items = assertFeishuOk(resp, `Feishu im/v1/messages/${messageId} failed`).items ?? []
  if (items.length === 0) return null

  const root = items.find((item) => item.message_id === messageId) ?? items[0]!
  if (options?.expectedChatId && root.chat_id !== options.expectedChatId) return null
  return normalizeFeishuHistoryMessage(transport, credentials, root, items, options)
}

export async function normalizeFeishuHistoryMessage(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  root: FeishuApiMessageItem,
  items: readonly FeishuApiMessageItem[],
  options?: FetchFeishuMessageOptions
): Promise<ResolvedRemoteMessage | null> {
  const messageId = root.message_id
  if (!messageId) return null
  const rootType = root.msg_type || 'text'
  const senderLabels = new Map<string, string>()
  for (const [id, name] of options?.knownNamesById ?? []) {
    if (id && name.trim()) senderLabels.set(id, name.trim())
  }
  harvestMentionNames(items, senderLabels, options?.onIdentityLearned)

  const state: ExpansionState = {
    rootMessageId: messageId,
    lines: [],
    attachments: [],
    visitedIds: new Set<string>([messageId]),
    senderLabels,
    fallbackIds: new Set<string>(),
    options,
    senderLookupsUsed: 0,
    itemCount: 0,
    truncated: false
  }
  const rootSender = await resolveSenderLabel(transport, credentials, state, root.sender)
  const senderMeta = {
    ...(root.chat_id && { chatId: root.chat_id }),
    ...(root.thread_id && { threadId: root.thread_id }),
    senderLabel: rootSender.label,
    senderOpenId: root.sender?.sender_type === 'user' ? root.sender.id : undefined,
    senderIsFallback: rootSender.isFallback,
    createTimeMs: Number(root.create_time) || undefined
  }

  if (rootType === 'merge_forward' && !root.deleted) {
    const byParent = new Map<string, FeishuApiMessageItem[]>()
    for (const item of items) {
      if (!item.message_id || item.message_id === messageId) continue
      const parent = item.upper_message_id || messageId
      const bucket = byParent.get(parent) ?? []
      bucket.push(item)
      byParent.set(parent, bucket)
    }
    await expandChildren(transport, credentials, messageId, byParent, 0, [], state)
    const footer = state.truncated
      ? `\n... (additional messages omitted; limit ${MAX_MERGE_FORWARD_ITEMS} items / depth ${MAX_MERGE_FORWARD_DEPTH})`
      : ''
    return {
      messageId,
      messageType: rootType,
      text:
        state.lines.length === 0
          ? '[Merged and Forwarded Message]'
          : `[Merged and Forwarded Messages]\n${state.lines.join('\n')}${footer}`,
      attachments: state.lines.length === 0 ? [] : state.attachments,
      ...senderMeta
    }
  }

  if (root.deleted) {
    return {
      messageId,
      messageType: rootType,
      text: '[Recalled message]',
      attachments: [],
      ...senderMeta
    }
  }

  const parsed = parseFeishuMessageContent(rootType, root.body?.content ?? '', messageId)
  const resolvedText = replaceFeishuMentionPlaceholders(parsed.rawText.trim(), root.mentions)
  const attachmentNote = !resolvedText ? formatAttachmentLabels(parsed.attachments) : ''
  return {
    messageId,
    messageType: rootType,
    text: [resolvedText, attachmentNote].filter(Boolean).join(' '),
    attachments: parsed.attachments,
    ...senderMeta
  }
}
