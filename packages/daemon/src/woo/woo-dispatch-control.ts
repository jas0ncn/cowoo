import { WOO_AGENT_ID, type WooDispatchList } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { getHandoffById } from '../coordinator/handoffs/handoff-dispatcher.js'
import { withTransaction } from '../db/row-mappers.js'
import {
  findDispatch,
  dispatchReceipt,
  type DispatchRecord,
  type WooWorkDispatchDeps
} from './woo-work-dispatch.js'

export function listWooDispatches(db: DatabaseSync, input: WooDispatchList) {
  const { requestId, projectId, threadId, agentId, status, limit, offset } = input
  const rows = db
    .prepare(`SELECT op.result_json AS result, t.title, p.name AS projectName, a.name AS agentName,
      m.created_at AS sentAt, substr(m.content,1,240) AS preview
    FROM woo_work_operations op
    JOIN messages m ON m.id=json_extract(op.result_json,'$.messageId')
    JOIN threads t ON t.id=m.thread_id
    JOIN projects p ON p.id=t.project_id
    JOIN handoff_events h ON h.id=json_extract(op.result_json,'$.handoffId') AND h.source_message_id=m.id
    LEFT JOIN agents a ON a.id=h.to_agent_id
    WHERE op.kind='dispatch' AND m.sender_agent_id=$woo AND t.hidden=0 AND t.direct_agent_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM connector_native_sessions n WHERE n.thread_id=t.id)
      AND ($requestId IS NULL OR op.request_id=$requestId)
      AND ($projectId IS NULL OR p.id=$projectId)
      AND ($threadId IS NULL OR t.id=$threadId)
      AND ($agentId IS NULL OR h.to_agent_id=$agentId)
      AND ($status IS NULL OR h.status=$status)
    ORDER BY m.created_at DESC, m.id DESC LIMIT $limit OFFSET $offset`)
    .all({
      woo: WOO_AGENT_ID,
      requestId: requestId ?? null,
      projectId: projectId ?? null,
      threadId: threadId ?? null,
      agentId: agentId ?? null,
      status: status ?? null,
      limit: limit + 1,
      offset
    })
  const dispatches = rows.slice(0, limit).map(({ result, ...row }) => ({
    ...row,
    ...dispatchReceipt(db, JSON.parse(String(result)) as DispatchRecord)
  }))
  return { dispatches, nextOffset: rows.length > limit ? offset + limit : null }
}

export function cancelWooDispatch(deps: WooWorkDispatchDeps, messageId: string) {
  const { db } = deps
  const outcome = withTransaction(db, () => {
    const record = findDispatch(db, messageId)
    if (!record) throw new Error('Woo dispatch not found.')
    const handoff = getHandoffById(db, record.handoffId)
    if (handoff?.status === 'cancelled') return { record, changed: false }
    if (record.group?.status === 'sending')
      throw new Error('Group delivery in progress. Check the receipt before cancelling.')
    const changed = db
      .prepare(`UPDATE handoff_events SET status='cancelled', dispatched_at=NULL
      WHERE id=? AND source_message_id=? AND from_agent_id=? AND status IN ('queued','pending_confirm')
      AND NOT EXISTS (SELECT 1 FROM messages WHERE relay_id=handoff_events.id)`)
      .run(record.handoffId, messageId, WOO_AGENT_ID)
    if (!changed.changes) throw new Error('Only unstarted Woo handoffs can be cancelled.')
    if (record.group && ['pending', 'failed'].includes(record.group.status)) {
      db.prepare(`UPDATE woo_work_operations SET result_json=json_set(result_json,'$.group.status','blocked')
        WHERE kind='dispatch' AND json_extract(result_json,'$.messageId')=?`).run(messageId)
    }
    return { record: findDispatch(db, messageId)!, changed: true }
  })
  const { record, changed } = outcome
  if (changed) {
    deps.onHandoffUpdated(getHandoffById(db, record.handoffId)!)
    deps.onPublicDeliveriesCommitted(record.threadId)
  }
  return dispatchReceipt(db, record)
}
