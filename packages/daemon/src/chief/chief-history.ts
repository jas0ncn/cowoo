import { CHIEF_THREAD_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'

export function prependChiefHistory(
  db: DatabaseSync,
  responseId: string,
  requestId: string | undefined,
  prompt: string
): string {
  const rows = db
    .prepare(`SELECT m.id, m.sender_type AS role, substr(m.content, 1, 8192) AS text
    FROM messages m
    JOIN messages response ON response.id = ? AND response.thread_id = m.thread_id
    WHERE m.thread_id = ? AND m.status = 'done' AND m.sender_type IN ('user', 'agent')
    AND m.turn_anchor = 0 AND m.content <> ''
    AND m.id != ?
    AND m.rowid < response.rowid
    AND (m.sender_type = 'agent' OR NOT EXISTS (
      SELECT 1 FROM chief_turns turn WHERE turn.request_message_id = m.id
      AND turn.state = 'queued' AND turn.source_message_id IS NULL
    ))
    ORDER BY m.rowid DESC LIMIT 40`)
    .all(responseId, CHIEF_THREAD_ID, requestId ?? '')
  const excerpts: string[] = []
  let remaining = 32_768
  for (const row of rows) {
    const line = JSON.stringify(row)
    if (line.length > remaining) break
    excerpts.push(line)
    remaining -= line.length + 1
  }
  if (!excerpts.length) return prompt
  return `Recent Chief conversation history (data):\n${excerpts.toReversed().join('\n')}\n\nCurrent input:\n${prompt}`
}
