import { z } from 'zod'

const threadLinkPrefix = 'cowoo-thread:'
const threadLinkPattern = /^cowoo-thread:([\w-]+)\/([\w-]+)$/

export function formatThreadLink(projectId: string, threadId: string): string {
  return `${threadLinkPrefix}${projectId}/${threadId}`
}

export function parseThreadLink(link: string): { projectId: string; threadId: string } | null {
  const match = threadLinkPattern.exec(link)
  return match ? { projectId: match[1]!, threadId: match[2]! } : null
}

export const ThreadOriginSchema = z.object({
  projectId: z.string(),
  sourceThreadId: z.string(),
  sourceMessageId: z.string(),
  sourceTitle: z.string(),
  sourceIsDirect: z.boolean(),
  agentId: z.string(),
  agentName: z.string()
})

export interface WorkingAgentItem {
  readonly kind: 'agent_working'
  readonly agent_id: string
  readonly agent_name: string
  readonly trigger_message_id: string
}
