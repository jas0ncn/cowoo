import { normalizeAgentNameKey, messageAgentMentions, type Agent } from '@cowoo/shared'

export function resolveHumanMessageRecipients<T extends Pick<Agent, 'id' | 'name'>>(
  text: string,
  roster: readonly T[]
): T[] {
  const targets = new Set<T>()
  for (const { name } of messageAgentMentions(
    text,
    roster.map((agent) => agent.name)
  )) {
    targets.add(resolveRecipient(name, roster))
  }
  return [...targets]
}

export function resolveFirstMessageRecipient<T extends Pick<Agent, 'id' | 'name'>>(
  text: string,
  roster: readonly T[]
): T | undefined {
  const first = messageAgentMentions(
    text,
    roster.map((agent) => agent.name)
  )[0]
  return first ? resolveRecipient(first.name, roster) : undefined
}

function resolveRecipient<T extends Pick<Agent, 'id' | 'name'>>(
  name: string,
  roster: readonly T[]
): T {
  const matches = roster.filter(
    (agent) => normalizeAgentNameKey(agent.name) === normalizeAgentNameKey(name)
  )
  if (matches.length !== 1) throw new Error(`Select an available, unambiguous agent for @${name}.`)
  return matches[0]!
}
