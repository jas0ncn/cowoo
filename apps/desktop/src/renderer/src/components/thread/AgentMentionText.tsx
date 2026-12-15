import { agentToneClass } from '@/components/avatar/AgentAvatar'
import { agentMentionPattern, type Agent } from '@cowoo/shared'
import { type ReactNode } from 'react'
import { AgentContactPopover } from './AgentContactPopover'

export function AgentMentionLink({
  agent,
  label
}: {
  readonly agent: Agent
  readonly label?: string
}) {
  return (
    <AgentContactPopover agent={agent}>
      <button
        type="button"
        className={`inline cursor-pointer font-semibold ${agentToneClass(agent)}`}
      >
        {label ?? `@${agent.name}`}
      </button>
    </AgentContactPopover>
  )
}

export function renderTextWithMentions(
  text: string,
  agentsByLowerName: ReadonlyMap<string, Agent>,
  precompiledPattern?: RegExp | null
): ReactNode {
  const pattern =
    precompiledPattern !== undefined
      ? precompiledPattern
      : agentMentionPattern(agentsByLowerName.keys())
  if (!pattern) return text
  const parts: ReactNode[] = []
  let end = 0
  for (const match of text.matchAll(pattern)) {
    const agent = agentsByLowerName.get(match[1]!.toLowerCase())!
    parts.push(
      text.slice(end, match.index),
      <AgentMentionLink key={match.index} agent={agent} label={match[0]} />
    )
    end = match.index + match[0].length
  }
  return parts.length ? [...parts, text.slice(end)] : text
}
