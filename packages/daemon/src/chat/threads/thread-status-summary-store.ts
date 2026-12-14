import {
  CHIEF_THREAD_ID,
  THREAD_COMPLETION_CAP,
  type ThreadStatus,
  type ThreadStatusSummary
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { COUNTABLE_AGENT_COMPLETION_SQL } from './thread-listing-sql.js'

interface ActiveThreadRow {
  readonly thread_id: string
  readonly project_id: string
  readonly direct_agent_id: string | null
  readonly status: ThreadStatus
}

interface CompletionRow {
  readonly id: string
  readonly completed_at: number
}

interface PendingHandoffRow {
  readonly thread_id: string
  readonly id: string
}

export function listThreadStatusSummaries(
  db: DatabaseSync,
  since = 0,
  limit = THREAD_COMPLETION_CAP
): ThreadStatusSummary[] {
  const threads = db
    .prepare(
      `SELECT t.id AS thread_id, t.project_id, t.direct_agent_id, t.status
       FROM threads t
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN agents a ON a.id = t.direct_agent_id
       WHERE (t.hidden = 0 AND p.archived_at IS NULL
         AND t.archived_at IS NULL
         AND t.status != 'archived'
         AND (
           t.direct_agent_id IS NULL
           OR (
             a.id IS NOT NULL
             AND a.archived_at IS NULL
             AND (
               a.project_id = t.project_id
               OR EXISTS (
                 SELECT 1 FROM project_global_agents pga
                 WHERE pga.project_id = t.project_id AND pga.agent_id = a.id
               )
             )
           )
         )) OR t.id = ?`
    )
    .all(CHIEF_THREAD_ID) as unknown as ActiveThreadRow[]

  if (threads.length === 0) return []

  const pendingHandoffRows = db
    .prepare(
      `SELECT thread_id, id
       FROM handoff_events
       WHERE status = 'pending_confirm'
       ORDER BY created_at ASC, id ASC`
    )
    .all() as unknown as PendingHandoffRow[]

  const pendingHandoffsByThread = new Map<string, string[]>()
  for (const row of pendingHandoffRows) {
    const list = pendingHandoffsByThread.get(row.thread_id)
    if (list) list.push(row.id)
    else pendingHandoffsByThread.set(row.thread_id, [row.id])
  }

  // Inclusive >= since and deterministic (completed_at DESC, id DESC) preserve same-ms siblings across restarts.
  const completionsStmt = db.prepare(
    `SELECT m.id, m.completed_at
     FROM messages m
     WHERE m.thread_id = ?
       AND ${COUNTABLE_AGENT_COMPLETION_SQL}
       AND (m.thread_id != ? OR m.turn_anchor = 0)
       AND m.completed_at >= ?
     ORDER BY m.completed_at DESC, m.id DESC
     LIMIT ?`
  )

  return threads.map((row) => {
    const completions = completionsStmt.all(
      row.thread_id,
      CHIEF_THREAD_ID,
      since,
      limit
    ) as unknown as CompletionRow[]
    return {
      threadId: row.thread_id,
      projectId: row.project_id,
      ...(row.direct_agent_id ? { directAgentId: row.direct_agent_id } : {}),
      status: row.status,
      recentCompletions: completions.map((item) => ({
        id: item.id,
        completedAt: item.completed_at
      })),
      pendingConfirmHandoffIds: pendingHandoffsByThread.get(row.thread_id) ?? []
    }
  })
}
