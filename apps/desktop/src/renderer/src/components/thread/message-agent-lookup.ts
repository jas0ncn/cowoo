import { agentMentionPattern, normalizeAgentNameKey, type Agent } from '@cowoo/shared'

export function messageAgentLookup(agents: readonly Agent[]) {
  const agentsById = new Map(agents.map((a) => [a.id, a]))
  const agentsByLowerName = new Map(agents.map((a) => [normalizeAgentNameKey(a.name), a]))
  return {
    agentsById,
    agentsByLowerName,
    mentionPattern: agentMentionPattern(agentsByLowerName.keys())
  }
}
