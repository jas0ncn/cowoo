import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { CowooMcpCallerIds } from '../mcp/cowoo-mcp-caller.js'

export const CHIEF_STORAGE_PROJECT_ID = 'cowoo-chief-storage'

export function isChiefScope(caller: CowooMcpCallerIds): boolean {
  return (
    caller.agentId === CHIEF_AGENT_ID ||
    caller.threadId === CHIEF_THREAD_ID ||
    caller.projectId === CHIEF_STORAGE_PROJECT_ID
  )
}

export function isChiefCaller(
  db: DatabaseSync,
  caller: CowooMcpCallerIds & { readonly sourceMessageId: string },
  isActiveTurn: boolean
): boolean {
  return Boolean(
    isActiveTurn &&
    caller.agentId === CHIEF_AGENT_ID &&
    caller.threadId === CHIEF_THREAD_ID &&
    caller.projectId === CHIEF_STORAGE_PROJECT_ID &&
    db
      .prepare(`SELECT 1 FROM messages
      WHERE id = ? AND thread_id = ? AND sender_type = 'agent'
      AND sender_agent_id = ? AND status = 'streaming'`)
      .get(caller.sourceMessageId, CHIEF_THREAD_ID, CHIEF_AGENT_ID)
  )
}
