import type {
  BotCredentials,
  NormalizedInboundMention,
  ResolvedMessageMention
} from '../../connector-provider-adapter.js'
import { assertFeishuOk, type FeishuApiTransport } from './feishu-http-client.js'

interface FeishuMention {
  readonly key?: string
  readonly openId?: string
  readonly name?: string
}

export interface FeishuApiMessageMention {
  readonly key?: string
  readonly id?: string | { readonly open_id?: string; readonly union_id?: string }
  readonly id_type?: string
  readonly name?: string
}

export interface FeishuMentionFormatOptions {
  readonly stripOpenIds?: ReadonlySet<string> | readonly string[]
  readonly replaceByOpenId?: ReadonlyMap<string, string>
  readonly stripKeys?: ReadonlySet<string> | readonly string[]
  readonly replaceByKey?: ReadonlyMap<string, string>
}

const ALL_MENTION_KEYS = ['@_all', '@_user_all']

function formatMentionName(name: string): string {
  return name.startsWith('@') ? name : `@${name}`
}

function normalizeMentionFormatOptions(
  botOpenIdOrOptions?: string | null | FeishuMentionFormatOptions
): {
  readonly stripOpenIds: ReadonlySet<string>
  readonly replaceByOpenId: ReadonlyMap<string, string>
  readonly stripKeys: ReadonlySet<string>
  readonly replaceByKey: ReadonlyMap<string, string>
} {
  if (!botOpenIdOrOptions) {
    return {
      stripOpenIds: new Set(),
      replaceByOpenId: new Map(),
      stripKeys: new Set(),
      replaceByKey: new Map()
    }
  }
  if (typeof botOpenIdOrOptions === 'string') {
    return {
      stripOpenIds: new Set([botOpenIdOrOptions]),
      replaceByOpenId: new Map(),
      stripKeys: new Set(),
      replaceByKey: new Map()
    }
  }
  const stripOpenIds =
    botOpenIdOrOptions.stripOpenIds instanceof Set
      ? botOpenIdOrOptions.stripOpenIds
      : new Set(botOpenIdOrOptions.stripOpenIds ?? [])
  const stripKeys =
    botOpenIdOrOptions.stripKeys instanceof Set
      ? botOpenIdOrOptions.stripKeys
      : new Set(botOpenIdOrOptions.stripKeys ?? [])
  return {
    stripOpenIds,
    replaceByOpenId: botOpenIdOrOptions.replaceByOpenId ?? new Map(),
    stripKeys,
    replaceByKey: botOpenIdOrOptions.replaceByKey ?? new Map()
  }
}

export function createFeishuMentionFormatter(
  mentions: readonly FeishuMention[] = [],
  botOpenIdOrOptions?: string | null | FeishuMentionFormatOptions
) {
  const { stripOpenIds, replaceByOpenId, stripKeys, replaceByKey } =
    normalizeMentionFormatOptions(botOpenIdOrOptions)
  const byKey = new Map<string, FeishuMention>()
  const byOpenId = new Map<string, FeishuMention>()
  for (const mention of mentions) {
    if (mention.key?.trim()) byKey.set(mention.key.trim(), mention)
    if (mention.openId) byOpenId.set(mention.openId, mention)
  }

  const keys = [...new Set([...byKey.keys(), ...ALL_MENTION_KEYS])]
    .toSorted((a, b) => b.length - a.length)
    .map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const pattern = new RegExp(`(${keys.join('|')})(?![a-zA-Z0-9_])([ \\t]*)`, 'g')

  return {
    text(text: string): string {
      return text.replace(pattern, (_match, key: string, space: string) => {
        const mention = byKey.get(key)
        const openId = mention?.openId
        const replacement =
          replaceByKey.get(key) ?? (openId ? replaceByOpenId.get(openId) : undefined)
        if (replacement !== undefined) return replacement + space
        if (stripKeys.has(key) || (openId && stripOpenIds.has(openId))) return ''
        const isAll = openId === 'all' || ALL_MENTION_KEYS.includes(key)
        const name = mention?.name?.trim() || (isAll ? 'All' : '')
        return (name ? formatMentionName(name) : key) + space
      })
    },
    post(userId: string, userName: string): string {
      const mention = byKey.get(userId) ?? byOpenId.get(userId)
      const isAll = userId === 'all' || ALL_MENTION_KEYS.includes(userId)
      const openId = mention?.openId ?? (!isAll && userId ? userId : undefined)
      const replacement =
        replaceByKey.get(userId) ??
        (mention?.key ? replaceByKey.get(mention.key) : undefined) ??
        (openId ? replaceByOpenId.get(openId) : undefined)
      if (replacement !== undefined) return replacement
      if (
        stripKeys.has(userId) ||
        (mention?.key && stripKeys.has(mention.key)) ||
        (openId && stripOpenIds.has(openId))
      ) {
        return ''
      }
      const label = userName.trim() || mention?.name?.trim() || (isAll ? 'All' : userId)
      return label ? formatMentionName(label) : ''
    }
  }
}

export function createFeishuHistoryMentionFormatter(mentions?: readonly FeishuApiMessageMention[]) {
  return createFeishuMentionFormatter(
    mentions?.map(({ key, id, name }) => ({
      key,
      openId: typeof id === 'string' ? id : id?.open_id,
      name
    }))
  )
}

export function replaceFeishuMentionPlaceholders(
  text: string,
  mentions: readonly FeishuApiMessageMention[] | undefined
): string {
  return createFeishuHistoryMentionFormatter(mentions).text(text)
}

export async function fetchFeishuMessageMentions(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  messageId: string
): Promise<readonly ResolvedMessageMention[]> {
  const resp = await transport.requestJson<{
    readonly items?: ReadonlyArray<{
      readonly message_id?: string
      readonly mentions?: readonly FeishuApiMessageMention[]
    }>
  }>(credentials, {
    method: 'GET',
    path: `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}`,
    query: { user_id_type: 'open_id' }
  })
  const items = assertFeishuOk(resp, `Feishu im/v1/messages/${messageId} failed`).items ?? []
  const root = items.find((item) => item.message_id === messageId) ?? items[0]
  if (!root?.mentions?.length) return []
  return root.mentions.map((mention) => ({
    key: mention.key,
    id: typeof mention.id === 'string' ? mention.id : mention.id?.open_id,
    idType: mention.id_type,
    name: mention.name
  }))
}

export function collectFeishuPostAtMentions(
  rawContent: string,
  existing: readonly NormalizedInboundMention[]
): NormalizedInboundMention[] {
  if (!rawContent) return [...existing]
  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown>
    const localeBlock =
      (parsed.zh_cn as Record<string, unknown> | undefined) ??
      (parsed.en_us as Record<string, unknown> | undefined) ??
      parsed
    const contentRows = Array.isArray(localeBlock.content) ? localeBlock.content : []
    const seenOpenIds = new Set(
      existing.map((m) => m.openId).filter((id): id is string => Boolean(id))
    )
    const merged = [...existing]
    for (const row of contentRows) {
      if (!Array.isArray(row)) continue
      for (const node of row) {
        if (!node || typeof node !== 'object') continue
        const elem = node as Record<string, unknown>
        if (elem.tag !== 'at' || typeof elem.user_id !== 'string') continue
        const userId = elem.user_id.trim()
        if (!userId.startsWith('ou_') || seenOpenIds.has(userId)) continue
        seenOpenIds.add(userId)
        const name =
          typeof elem.user_name === 'string' && elem.user_name.trim()
            ? elem.user_name.trim()
            : undefined
        merged.push({ key: userId, openId: userId, name })
      }
    }
    return merged
  } catch {
    return [...existing]
  }
}
