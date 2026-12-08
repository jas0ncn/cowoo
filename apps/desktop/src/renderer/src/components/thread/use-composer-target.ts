import type { Agent } from '@cowoo/shared'
import { useMemo } from 'react'
import { EMPTY_MESSAGES, EMPTY_QUEUE, useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_HANDOFFS, useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import {
  findMentionedAgents,
  insertAgentMention,
  lastAddressedAgent
} from './composer-mention-parser'

/** Legacy `@` quick-dispatch targeting: recipients are parsed from the draft text. */
export function useComposerTarget(
  agents: readonly Agent[],
  directAgent: Agent | undefined,
  draft: string,
  fallbackAgentId: string | null
) {
  const pickerAgents = useMemo(
    () => (directAgent ? [directAgent] : findMentionedAgents(draft, agents)),
    [directAgent, draft, agents]
  )
  const mentionedAgent = pickerAgents[0]
  const activeTarget = useMemo(
    () =>
      directAgent ??
      mentionedAgent ??
      agents.find((agent) => agent.id === fallbackAgentId) ??
      agents.find((agent) => agent.scope !== 'builtin') ??
      agents[0] ??
      null,
    [directAgent, mentionedAgent, fallbackAgentId, agents]
  )

  return { pickerAgents, activeTarget }
}

/** Default assignee for a fresh composer: the most recently addressed agent, else the manager. */
export function useDefaultComposerAgent(
  projectId: string,
  threadId: string,
  agents: readonly Agent[],
  direct?: Agent
): { agent: Agent | undefined; mention: string } {
  const managerId = useWorkspaceStore(
    (s) => s.projects.find((p) => p.id === projectId)?.managerAgentId
  )
  const handoffs = useThreadHandoffsStore((s) => s.handoffsByThread[threadId] ?? EMPTY_HANDOFFS)
  const recent = useThreadMessagesStore(
    (s) =>
      direct ??
      lastAddressedAgent(
        agents,
        s.messagesByThread[threadId] ?? EMPTY_MESSAGES,
        s.queueByThread[threadId] ?? EMPTY_QUEUE,
        handoffs
      )
  )
  const agent =
    recent ??
    agents.find((a) => a.id === managerId) ??
    agents.find((a) => a.scope !== 'builtin') ??
    agents[0]
  const mention =
    !direct && agent
      ? insertAgentMention('', agent.name, { start: 0, end: 0 }, agents).nextText
      : ''
  return { agent, mention }
}
