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

const ALL_MENTION_KEYS = ['@_all', '@_user_all']

function formatMentionName(name: string): string {
  return name.startsWith('@') ? name : `@${name}`
}

export function createFeishuMentionFormatter(
  mentions: readonly FeishuMention[] = [],
  botOpenId?: string | null
) {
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
        if (botOpenId && mention?.openId === botOpenId) return ''
        const isAll = mention?.openId === 'all' || ALL_MENTION_KEYS.includes(key)
        const name = mention?.name?.trim() || (isAll ? 'All' : '')
        return (name ? formatMentionName(name) : key) + space
      })
    },
    post(userId: string, userName: string): string {
      const mention = byKey.get(userId) ?? byOpenId.get(userId)
      if (botOpenId && (userId === botOpenId || mention?.openId === botOpenId)) return ''
      const isAll = userId === 'all' || ALL_MENTION_KEYS.includes(userId)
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
