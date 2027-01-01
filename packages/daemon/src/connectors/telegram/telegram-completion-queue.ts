import type { DatabaseSync } from 'node:sqlite'

export function pinTelegramDiscussionRequest(
  db: DatabaseSync,
  discussionId: string,
  threadId: string,
  anchorMessageId: string | null
): void {
  if (!anchorMessageId) return
  // Follow the publishing turn. A reply reference on a publication can point to another task.
  db.prepare(`WITH RECURSIVE ancestry(id) AS (
    VALUES ($anchorMessageId) UNION
    SELECT COALESCE(message.turn_id, CASE WHEN message.turn_anchor = 1 THEN message.reply_to_message_id END)
    FROM ancestry JOIN messages message ON message.id = ancestry.id
    WHERE message.thread_id = $threadId AND message.sender_type = 'agent'
  )
  INSERT OR IGNORE INTO telegram_discussion_requests (discussion_id, request_id)
  SELECT $discussionId, request.id
  FROM ancestry JOIN telegram_requests request ON request.id = ancestry.id
  JOIN messages original ON original.id = request.id AND original.thread_id = $threadId
  WHERE request.thread_id = $threadId AND original.sender_type = 'user'
    AND json_extract(original.origin_json, '$.provider') = 'telegram'
  LIMIT 1`).run({ discussionId, threadId, anchorMessageId })
}

export function queueTelegramDiscussionSummary(
  db: DatabaseSync,
  discussionId: string,
  summaryMessageId: string
): void {
  db.prepare(`INSERT OR IGNORE INTO telegram_completion_candidates (message_id, request_id, kind)
    SELECT ?, request_id, 'discussion_summary' FROM telegram_discussion_requests
    WHERE discussion_id = ?`).run(summaryMessageId, discussionId)
}

export function queueTelegramExplicitReply(
  db: DatabaseSync,
  threadId: string,
  replyToMessageId: string,
  responseMessageId: string
): void {
  db.prepare(`INSERT OR IGNORE INTO telegram_completion_candidates (message_id, request_id, kind)
    SELECT $responseMessageId, request.id, 'explicit_reply'
    FROM telegram_requests request
    JOIN messages original ON original.id = request.id AND original.thread_id = $threadId
    WHERE request.id = $replyToMessageId AND request.thread_id = $threadId
      AND original.sender_type = 'user' AND json_extract(original.origin_json, '$.provider') = 'telegram'`).run(
    { threadId, replyToMessageId, responseMessageId }
  )
}

interface TelegramCompletion {
  message_id: string
  request_id: string
  thread_id: string
  content: string
  eligible: number
}

export function settledTelegramCompletions(db: DatabaseSync): TelegramCompletion[] {
  return db
    .prepare(`SELECT candidate.message_id, candidate.request_id, message.thread_id, message.content,
    CASE WHEN request.state = 'finished' AND request.thread_id = message.thread_id
      AND message.status = 'done' AND trim(message.content) <> '' AND (
        candidate.kind = 'discussion_summary' OR (
          publishing_turn.status = 'done' AND NOT EXISTS (
            SELECT 1 FROM messages later
            WHERE later.turn_id = message.turn_id AND later.thread_id = message.thread_id
              AND later.turn_anchor = 0 AND later.rowid > message.rowid
          )
        )
      ) THEN 1 ELSE 0 END AS eligible
    FROM telegram_completion_candidates candidate
    JOIN telegram_requests request ON request.id = candidate.request_id
    JOIN messages message ON message.id = candidate.message_id
    LEFT JOIN messages publishing_turn ON publishing_turn.id = message.turn_id
    WHERE request.state IN ('finished', 'cancelled') AND message.turn_pending = 0
    ORDER BY candidate.rowid LIMIT 256`)
    .all() as unknown as TelegramCompletion[]
}
