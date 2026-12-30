import {
  normalizeAgentNameKey,
  messageAgentMentions,
  formatStructuredAgentMention,
  maskMarkdownCode,
  type HandoffEvent,
  type Message,
  type QueuedTurnItem,
  type Agent
} from '@cowoo/shared'

export interface ActiveMentionRange {
  readonly start: number
  readonly end: number
  readonly query: string
}

/** Detects an active "@query" token immediately before the caret anywhere in the input. */
export function detectActiveMentionQuery(
  text: string,
  caret: number,
  agents: readonly Agent[] = []
): ActiveMentionRange | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length))
  const beforeCaret = maskMarkdownCode(text).slice(0, safeCaret)
  const currentLine = beforeCaret.slice(beforeCaret.lastIndexOf('\n') + 1)
  if ((currentLine.match(/(?<!\\)`/g)?.length ?? 0) % 2 === 1) return null
  const match = beforeCaret.match(/(?<![A-Za-z0-9._+\-@])@([^@<>\n\r\t[\]]*)$/)
  if (!match) {
    return null
  }
  const rawQuery = match[1] ?? ''
  const query = rawQuery.trimEnd()
  const lower = normalizeAgentNameKey(query)
  if (query !== rawQuery && !agents.some(({ name }) => normalizeAgentNameKey(name) === lower))
    return null
  if (
    query.includes(' ') &&
    agents.some((a) => lower.startsWith(normalizeAgentNameKey(a.name) + ' ')) &&
    !agents.some((a) => normalizeAgentNameKey(a.name).startsWith(lower))
  )
    return null
  const atIndex = safeCaret - rawQuery.length - 1
  if (atIndex < 0 || text[atIndex] !== '@') {
    return null
  }
  return { start: atIndex, end: safeCaret, query }
}

export function findMentionedAgents(text: string, agents: readonly Agent[]): Agent[] {
  const mentioned = new Set<Agent>()
  for (const { name } of messageAgentMentions(
    text,
    agents.map((agent) => agent.name)
  )) {
    const agent = agents.find(
      (item) => normalizeAgentNameKey(item.name) === normalizeAgentNameKey(name)
    )
    if (agent) mentioned.add(agent)
  }
  return [...mentioned]
}

/** Replaces the active @query span (or inserts at caret) with a structured agent mention. */
export function insertAgentMention(
  text: string,
  agentName: string,
  range: { readonly start: number; readonly end: number }
): { readonly nextText: string; readonly nextCaret: number } {
  return insertMentionToken(text, formatStructuredAgentMention(agentName), range)
}

export function insertMentionToken(
  text: string,
  token: string,
  range: { readonly start: number; readonly end: number }
): { readonly nextText: string; readonly nextCaret: number } {
  const prefix = text.slice(0, range.start)
  const suffix = text.slice(range.end)
  const needsLeadingSpace =
    prefix.length > 0 && !/[\s(\uff08，。、：；！？「『“‘【《]$/.test(prefix)
  const needsTrailingSpace = suffix.length === 0 || !/^\s/.test(suffix)
  const insertion = `${needsLeadingSpace ? ' ' : ''}${token}${needsTrailingSpace ? ' ' : ''}`
  const nextText = `${prefix}${insertion}${suffix}`
  const nextCaret = prefix.length + insertion.length
  return { nextText, nextCaret }
}

/**
 * Removes leading `@Agent` recipient mentions so the remaining text is the actual message body.
 * Used to decide whether the composer holds user-authored content, ignoring the leading mentions.
 */
export function stripLeadingAgentMentions(text: string, agents: readonly Agent[]): string {
  let end = 0
  for (const mention of messageAgentMentions(
    text,
    agents.map(({ name }) => name)
  )) {
    if (text.slice(end, mention.index).trim()) break
    if (
      !agents.some(
        (agent) => normalizeAgentNameKey(agent.name) === normalizeAgentNameKey(mention.name)
      )
    )
      break
    end = mention.index + mention.length
  }
  return text.slice(end).trim()
}

/** A renamed recipient can still be identified by the ID stored with the message. */
export function lastAddressedAgent(
  agents: readonly Agent[],
  messages: readonly Pick<
    Message,
    'senderType' | 'targetAgentId' | 'recipientAgentIds' | 'content' | 'createdAt'
  >[],
  queue: readonly Pick<QueuedTurnItem, 'content' | 'targetAgentId' | 'createdAt'>[],
  handoffs: readonly Pick<
    HandoffEvent,
    'toAgentId' | 'createdAt' | 'status' | 'dispatchedAt'
  >[] = []
): Agent | undefined {
  function recipient(item: { content: string; targetAgentId: string | null }) {
    return (
      agents.find(({ id }) => id === item.targetAgentId) ??
      findMentionedAgents(item.content, agents)[0]
    )
  }
  const pending = queue.findLast((item) => recipient(item))
  let latest = pending ? recipient(pending) : undefined
  let time = pending?.createdAt ?? -1
  for (const handoff of handoffs) {
    const dispatchedAt = handoff.dispatchedAt ?? handoff.createdAt
    if (handoff.status !== 'dispatched' || dispatchedAt < time) continue
    const agent = agents.find((item) => item.id === handoff.toAgentId)
    if (agent) {
      latest = agent
      time = dispatchedAt
    }
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.createdAt <= time) break
    if (message.senderType === 'user') {
      const explicitId = message.recipientAgentIds?.[0] ?? message.targetAgentId
      const explicit = explicitId ? agents.find((agent) => agent.id === explicitId) : undefined
      if (explicit) return explicit
      const agent = recipient(message)
      if (agent) return agent
    }
  }
  return latest
}
