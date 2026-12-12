import {
  DIRECT_THREAD_COMPLETION_CAP,
  type DirectThreadSummary,
  type ThreadStatus
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { COUNTABLE_AGENT_COMPLETION_SQL } from './thread-listing-sql.js'

interface ActiveDirectThreadRow {
  readonly thread_id: string
  readonly project_id: string
  readonly agent_id: string
  readonly status: ThreadStatus
}

interface CompletionRow {
  readonly id: string
  readonly completed_at: number
}

interface ThreadRoutingMetaRow {
  readonly project_id: string
  readonly direct_agent_id: string | null
}

export interface ThreadRoutingMeta {
  readonly projectId: string
  readonly directAgentId?: string
}

export function getThreadRoutingMeta(db: DatabaseSync, threadId: string): ThreadRoutingMeta | null {
  const row = db
    .prepare('SELECT project_id, direct_agent_id FROM threads WHERE id = ?')
    .get(threadId) as ThreadRoutingMetaRow | undefined
  if (!row) return null
  return {
    projectId: row.project_id,
    ...(row.direct_agent_id ? { directAgentId: row.direct_agent_id } : {})
  }
}

export function listDirectThreadSummaries(
  db: DatabaseSync,
  since = 0,
  limit = DIRECT_THREAD_COMPLETION_CAP
): DirectThreadSummary[] {
  const threads = db
    .prepare(
      `SELECT t.id AS thread_id, t.project_id, t.direct_agent_id AS agent_id, t.status
       FROM threads t
       JOIN projects p ON p.id = t.project_id
       JOIN agents a ON a.id = t.direct_agent_id
       WHERE t.hidden = 0 AND t.direct_agent_id IS NOT NULL
         AND p.archived_at IS NULL
         AND a.archived_at IS NULL
         AND (
           a.project_id = t.project_id
           OR EXISTS (
             SELECT 1 FROM project_global_agents pga
             WHERE pga.project_id = t.project_id AND pga.agent_id = a.id
           )
         )`
    )
    .all() as unknown as ActiveDirectThreadRow[]

  if (threads.length === 0) return []

  const completionsStmt = db.prepare(
    `SELECT m.id, m.completed_at
     FROM messages m
     WHERE m.thread_id = ?
       AND ${COUNTABLE_AGENT_COMPLETION_SQL}
       AND m.completed_at > ?
     ORDER BY m.completed_at DESC, m.rowid DESC
     LIMIT ?`
  )

  return threads.map((row) => {
    const completions = completionsStmt.all(
      row.thread_id,
      since,
      limit
    ) as unknown as CompletionRow[]
    return {
      threadId: row.thread_id,
      projectId: row.project_id,
      agentId: row.agent_id,
      status: row.status,
      recentCompletions: completions.map((item) => ({
        id: item.id,
        completedAt: item.completed_at
      }))
    }
  })
}
