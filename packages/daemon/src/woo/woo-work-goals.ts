import { WOO_AGENT_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { wooWorkOperation } from './woo-work-operation.js'

export function getWooWorkReplacement(db: DatabaseSync, requestId: string): string | null {
  const row = db
    .prepare(`SELECT json_extract(result_json, '$.requestId') AS requestId
    FROM woo_work_operations WHERE request_id = ? AND kind = 'supersede' AND operation_key = 'goal'`)
    .get(requestId) as { requestId: string } | undefined
  return row?.requestId ?? null
}

/** Called in the transaction that publishes the replacement dispatch. */
export function supersedeWooWork(db: DatabaseSync, requestId: string, replacementId: string) {
  if (requestId === replacementId) throw new Error('Redirecting work requires a new owner request.')
  const replacement = getWooWorkReplacement(db, requestId)
  if (replacement) {
    if (replacement !== replacementId) throw new Error('That dispatch was already superseded.')
    return []
  }

  wooWorkOperation(db, requestId, 'supersede', 'goal', { replacementId }).record({
    requestId: replacementId
  })
  db.prepare(`UPDATE woo_turns SET state = 'finished' WHERE request_message_id = ?
    AND source_message_id IS NOT NULL AND state = 'queued'`).run(requestId)
  return db
    .prepare(`UPDATE handoff_events SET status = 'cancelled', dispatched_at = NULL
    WHERE source_message_id IN (SELECT json_extract(result_json, '$.messageId')
      FROM woo_work_operations WHERE request_id = ? AND kind = 'dispatch')
    AND (status IN ('queued', 'pending_confirm') OR (status = 'dispatched'
      AND NOT EXISTS (SELECT 1 FROM messages WHERE relay_id = handoff_events.id)))
    RETURNING id, thread_id AS threadId`)
    .all(requestId) as { id: string; threadId: string }[]
}

// The alias refers to an existing messages row from the surrounding query.
export function wooDispatchForMessageSql(alias: 'm') {
  return `SELECT op.request_id FROM woo_work_operations op WHERE op.kind = 'dispatch' AND ${alias}.sender_type = 'agent'
    AND json_extract(op.result_json, '$.messageId') IN (${alias}.reply_to_message_id, (
      SELECT h.source_message_id FROM handoff_events h
      WHERE h.id = COALESCE(${alias}.relay_id, (SELECT anchor.relay_id FROM messages anchor
        WHERE anchor.id = ${alias}.turn_id))
    ))`
}

export function getWooWorkReportRequest(db: DatabaseSync, messageId: string): string | null {
  const row = db
    .prepare(`SELECT (${wooDispatchForMessageSql('m')}) AS requestId
    FROM messages m WHERE m.id = ?`)
    .get(messageId) as { requestId: string | null } | undefined
  return row?.requestId ?? null
}

export function isWooWorkReportSuperseded(db: DatabaseSync, messageId: string): boolean {
  const request = getWooWorkReportRequest(db, messageId)
  return request !== null && getWooWorkReplacement(db, request) !== null
}

// A dispatch is an instruction, never evidence that the work was performed.
export function currentWorkEvidence(
  db: DatabaseSync,
  message: { senderAgentId: string | null; messageId: string }
) {
  return message.senderAgentId !== WOO_AGENT_ID && !isWooWorkReportSuperseded(db, message.messageId)
}
