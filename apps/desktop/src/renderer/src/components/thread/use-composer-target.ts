import type { Agent } from '@cowoo/shared'
import { EMPTY_MESSAGES, EMPTY_QUEUE, useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_HANDOFFS, useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { insertAgentMention, lastAddressedAgent } from './composer-mention-parser'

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
    !direct && agent ? insertAgentMention('', agent.name, { start: 0, end: 0 }).nextText : ''
  return { agent, mention }
}
