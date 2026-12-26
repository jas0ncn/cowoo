import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { CowooMcpCallerIds } from '../mcp/cowoo-mcp-caller.js'

export const WOO_STORAGE_PROJECT_ID = 'cowoo-chief-storage'

export function isWooScope(caller: CowooMcpCallerIds): boolean {
  return (
    caller.agentId === WOO_AGENT_ID ||
    caller.threadId === WOO_THREAD_ID ||
    caller.projectId === WOO_STORAGE_PROJECT_ID
  )
}

export function isWooCaller(
  db: DatabaseSync,
  caller: CowooMcpCallerIds & { readonly sourceMessageId: string },
  isActiveTurn: boolean
): boolean {
  return Boolean(
    isActiveTurn &&
    caller.agentId === WOO_AGENT_ID &&
    caller.threadId === WOO_THREAD_ID &&
    caller.projectId === WOO_STORAGE_PROJECT_ID &&
    db
      .prepare(`SELECT 1 FROM messages
      WHERE id = ? AND thread_id = ? AND sender_type = 'agent'
      AND sender_agent_id = ? AND status = 'streaming'`)
      .get(caller.sourceMessageId, WOO_THREAD_ID, WOO_AGENT_ID)
  )
}
