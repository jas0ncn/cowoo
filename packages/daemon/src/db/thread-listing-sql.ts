import { THREAD_PREVIEW_LENGTH } from '@cowoo/shared'

export const LATEST_COMPLETION_SQL = `(SELECT MAX(completed_at) FROM messages WHERE thread_id = threads.id
  AND sender_type = 'agent' AND status = 'done') AS last_completed_at`

const TRIMMED_MESSAGE_SQL = 'trim(content, char(9, 10, 11, 12, 13, 32, 160, 12288))'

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
