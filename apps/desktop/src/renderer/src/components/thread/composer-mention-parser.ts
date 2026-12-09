import {
  agentMentionPattern,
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
  const match = beforeCaret.match(/(?:^|[\s(\uff08])@([^@\n\r\t[\]]*)$/)
  if (!match) {
    return null
  }
  const query = match[1] ?? ''
  const lower = query.toLowerCase()
  if (query.endsWith(' ')) return null
  if (
    query.includes(' ') &&
    agents.some((a) => lower.startsWith(a.name.toLowerCase() + ' ')) &&
    !agents.some((a) => a.name.toLowerCase().startsWith(lower))
  )
    return null
  const atIndex = safeCaret - query.length - 1
  if (atIndex < 0 || text[atIndex] !== '@') {
    return null
  }
  return { start: atIndex, end: safeCaret, query }
}

export function findMentionedAgents(text: string, agents: readonly Agent[]): Agent[] {
  const pattern = text && agentMentionPattern(agents.map((agent) => agent.name))
  if (!pattern) return []
  const mentioned = new Set<Agent>()
  for (const match of maskMarkdownCode(text).matchAll(pattern)) {
    const agent = agents.find((item) => item.name.toLowerCase() === match[1]?.toLowerCase())
    if (agent) mentioned.add(agent)
  }
  return [...mentioned]
}

/** Replaces the active @query span (or inserts at caret) with "@AgentName ". */
export function insertAgentMention(
  text: string,
  agentName: string,
  range: { readonly start: number; readonly end: number },
  agents: readonly Agent[] = []
): { readonly nextText: string; readonly nextCaret: number } {
  const prefix = text.slice(0, range.start)
  const suffix = text.slice(range.end)
  const needsLeadingSpace = prefix.length > 0 && !/[\s(\uff08]$/.test(prefix)
  const needsTrailingSpace = suffix.length === 0 || !/^\s/.test(suffix)
  // End the selected name before prose can extend it into another roster entry.
  const prefixName = `${agentName.toLowerCase()} `
  const delimiter = agents.some((agent) => agent.name.toLowerCase().startsWith(prefixName))
    ? ','
    : ''
  const insertion = `${needsLeadingSpace ? ' ' : ''}@${agentName}${delimiter}${needsTrailingSpace ? ' ' : ''}`
  const nextText = `${prefix}${insertion}${suffix}`
  const nextCaret = prefix.length + insertion.length
  return { nextText, nextCaret }
}

/**
 * Removes leading `@Agent` recipient mentions so the remaining text is the actual message body.
 * Used to decide whether the composer holds user-authored content, ignoring the leading mentions.
 */
export function stripLeadingAgentMentions(text: string, agents: readonly Agent[]): string {
  if (!agents.length) return text.trim()
  const names = agents.map((agent) => agent.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const leading = new RegExp(`^(?:\\s*@(?:${names.join('|')})(?=\\s|$|[.,!?;:)。，！？）])\\s*,?)+`, 'i')
  return text.replace(leading, '').trim()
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
  const pattern = agentMentionPattern(agents.map((agent) => agent.name))
  if (!pattern) return undefined
  function recipient(item: { content: string; targetAgentId: string | null }) {
    if (!item.content.includes('@')) return undefined
    const name = Array.from(maskMarkdownCode(item.content).matchAll(pattern!))
      .at(-1)?.[1]
      ?.toLowerCase()
    return (
      agents.find((agent) => agent.name.toLowerCase() === name) ??
      (/^@[a-z0-9_-]/i.test(item.content)
        ? agents.find((agent) => agent.id === item.targetAgentId)
        : undefined)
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
      const explicitId = message.recipientAgentIds?.[0]
      const explicit = explicitId ? agents.find((agent) => agent.id === explicitId) : undefined
      if (explicit) return explicit
      const agent = recipient(message)
      if (agent) return agent
    }
  }
  return latest
}
