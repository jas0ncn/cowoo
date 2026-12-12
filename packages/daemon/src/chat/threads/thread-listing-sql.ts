import type { DatabaseSync } from 'node:sqlite'
import type { Thread } from '@cowoo/shared'
import { rowToThread, type ThreadRow } from '../../db/row-mappers.js'
import { THREAD_PREVIEW_LENGTH } from '@cowoo/shared'

const TRIMMED_MESSAGE_SQL = 'trim(content, char(9, 10, 11, 12, 13, 32, 160, 12288))'
const TRIMMED_ALIASED_MESSAGE_SQL = 'trim(m.content, char(9, 10, 11, 12, 13, 32, 160, 12288))'

// Count one terminal completion per visible agent turn: exclude turn_id publication sub-rows
// and silent completed anchors that the timeline hides.
export const COUNTABLE_AGENT_COMPLETION_SQL = `m.sender_type = 'agent'
  AND m.turn_id IS NULL
  AND m.status IN ('done', 'error')
  AND m.completed_at IS NOT NULL
  AND NOT (
    m.turn_anchor = 1
    AND m.status = 'done'
    AND ${TRIMMED_ALIASED_MESSAGE_SQL} = ''
    AND (
      m.activity_json IS NULL
      OR (
        COALESCE(json_extract(m.activity_json, '$.explored'), 0) = 0
        AND COALESCE(json_extract(m.activity_json, '$.edits'), 0) = 0
        AND COALESCE(json_extract(m.activity_json, '$.commands'), 0) = 0
        AND COALESCE(json_extract(m.activity_json, '$.other'), 0) = 0
        AND COALESCE(json_extract(m.activity_json, '$.memoryUpdated'), 0) = 0
        AND COALESCE(json_extract(m.activity_json, '$.memoryFailed'), 0) = 0
      )
    )
    AND NOT EXISTS (SELECT 1 FROM messages pub WHERE pub.turn_id = m.id)
    AND NOT EXISTS (
      SELECT 1 FROM handoff_events h
      WHERE h.source_message_id = m.id AND h.status = 'pending_confirm'
    )
  )`

export const LATEST_COMPLETION_SQL = `(SELECT MAX(m.completed_at) FROM messages m WHERE m.thread_id = threads.id
  AND ${COUNTABLE_AGENT_COMPLETION_SQL}) AS last_completed_at`

export const THREAD_WITH_ACTIVITY_SQL = `SELECT threads.*, ${LATEST_COMPLETION_SQL},
  CASE WHEN direct_agent_id IS NULL THEN (
    SELECT json_object('id', id, 'createdAt', created_at,
      'text', substr(${TRIMMED_MESSAGE_SQL}, 1, ${THREAD_PREVIEW_LENGTH})) FROM messages
    WHERE thread_id = threads.id AND turn_anchor = 0 AND sender_type IN ('user', 'agent') AND status IN ('done', 'aborted')
      AND ${TRIMMED_MESSAGE_SQL} != ''
    ORDER BY created_at DESC, id DESC LIMIT 1
  ) END AS latest_text_message,
  CASE WHEN direct_agent_id IS NULL THEN (
    SELECT json_group_array(DISTINCT CASE sender_type
      WHEN 'agent' THEN sender_agent_id ELSE target_agent_id END)
    FROM messages WHERE thread_id = threads.id AND (
      (sender_type = 'agent' AND sender_agent_id IS NOT NULL) OR
      (sender_type = 'user' AND target_agent_id IS NOT NULL)
    )
  ) END AS participant_agent_ids
  FROM threads`

export function listProjectThreads(db: DatabaseSync, projectId: string): Thread[] {
  const sql = `${THREAD_WITH_ACTIVITY_SQL} WHERE project_id = ? AND hidden = 0 ORDER BY pinned DESC, COALESCE(last_user_message_at, created_at) DESC, updated_at DESC`
  const rows = db.prepare(sql).all(projectId) as unknown as ThreadRow[]
  return rows.map(rowToThread)
}

export function getThreadById(db: DatabaseSync, threadId: string): Thread | null {
  const row = db
    .prepare(`SELECT threads.*, ${LATEST_COMPLETION_SQL} FROM threads WHERE id = ?`)
    .get(threadId) as ThreadRow | undefined
  return row ? rowToThread(row) : null
}
