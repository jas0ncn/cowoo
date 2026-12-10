import { isThreadArchived, type Thread } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { rowToThread, type ThreadRow } from '../../db/row-mappers.js'
import { THREAD_WITH_ACTIVITY_SQL } from './thread-listing-sql.js'

export function getThreadWithActivityById(db: DatabaseSync, threadId: string): Thread | null {
  const row = db.prepare(`${THREAD_WITH_ACTIVITY_SQL} WHERE id = ?`).get(threadId) as
    | ThreadRow
    | undefined
  return row ? rowToThread(row) : null
}

export function archiveTaskThreadRow(
  db: DatabaseSync,
  existing: Thread | null,
  threadId: string,
  now = Date.now()
):
  | { readonly error: 'not_found' | 'direct_chat' }
  | { readonly thread: Thread; readonly previousPinned: boolean } {
  if (!existing) return { error: 'not_found' }
  if (existing.directAgentId) return { error: 'direct_chat' }
  if (isThreadArchived(existing)) {
    return {
      thread: getThreadWithActivityById(db, threadId) ?? existing,
      previousPinned: false
    }
  }
  // Preserve updated_at and last_user_message_at so unarchiving restores the original sort slot.
  db.prepare(
    `UPDATE threads
     SET status = 'archived', archived_at = ?, pinned = 0
     WHERE id = ? AND direct_agent_id IS NULL`
  ).run(now, threadId)
  return {
    thread: getThreadWithActivityById(db, threadId)!,
    previousPinned: existing.pinned
  }
}

export function unarchiveTaskThreadRow(
  db: DatabaseSync,
  existing: Thread | null,
  threadId: string,
  restorePinned = false
): { readonly error: 'not_found' | 'direct_chat' } | { readonly thread: Thread } {
  if (!existing) return { error: 'not_found' }
  if (existing.directAgentId) return { error: 'direct_chat' }
  if (!isThreadArchived(existing)) {
    return { thread: getThreadWithActivityById(db, threadId) ?? existing }
  }
  db.prepare(
    `UPDATE threads
     SET status = 'idle', archived_at = NULL, pinned = ?
     WHERE id = ? AND direct_agent_id IS NULL`
  ).run(restorePinned ? 1 : 0, threadId)
  return { thread: getThreadWithActivityById(db, threadId)! }
}

export function deleteTaskThreadRow(db: DatabaseSync, threadId: string): boolean {
  return Boolean(
    db
      .prepare(
        `DELETE FROM threads
         WHERE id = ?
           AND direct_agent_id IS NULL
           AND status NOT IN ('running', 'paused_guard')
           AND NOT EXISTS (SELECT 1 FROM messages WHERE thread_id = threads.id AND status = 'streaming')
           AND NOT EXISTS (
             SELECT 1 FROM handoff_events
             WHERE thread_id = threads.id AND status IN ('queued', 'pending_confirm')
           )`
      )
      .run(threadId).changes
  )
}
