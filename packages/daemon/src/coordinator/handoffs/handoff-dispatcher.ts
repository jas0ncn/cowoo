import { randomUUID } from 'node:crypto'
import { buildAgentPairKey, type Agent, type HandoffEvent, type HandoffStatus } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { rowToHandoff, type HandoffRow } from '../../db/row-mappers.js'
import { evaluateConsecutiveHandoffGuard } from './handoff-rate-limiter.js'

export type HandoffDequeueDecision =
  | { readonly action: 'none' }
  | { readonly action: 'dispatch'; readonly handoff: HandoffEvent }
  | { readonly action: 'pause'; readonly handoff: HandoffEvent; readonly guardReason: string }

export function listThreadHandoffs(db: DatabaseSync, threadId: string): HandoffEvent[] {
  const rows = db
    .prepare('SELECT * FROM handoff_events WHERE thread_id = ? ORDER BY created_at ASC')
    .all(threadId) as unknown as HandoffRow[]
  return rows.map(rowToHandoff)
}

export function getHandoffById(db: DatabaseSync, handoffId: string): HandoffEvent | null {
  const row = db.prepare('SELECT * FROM handoff_events WHERE id = ?').get(handoffId) as
    | HandoffRow
    | undefined
  return row ? rowToHandoff(row) : null
}

export function setHandoffStatus(
  db: DatabaseSync,
  handoffId: string,
  status: HandoffStatus,
  now = Date.now()
): HandoffEvent | null {
  db.prepare('UPDATE handoff_events SET status = ?, dispatched_at = ? WHERE id = ?').run(
    status,
    status === 'dispatched' ? now : null,
    handoffId
  )
  return getHandoffById(db, handoffId)
}

export function dequeueNextHandoff(
  db: DatabaseSync,
  input: {
    readonly threadId: string
    readonly nowMs?: number
    readonly handoffId?: string
  }
): HandoffDequeueDecision {
  const nextRow = db
    .prepare(
      `SELECT * FROM handoff_events
       WHERE thread_id = ? AND status = 'queued' AND (? IS NULL OR id = ?)
       ORDER BY created_at ASC
       LIMIT 1`
    )
    .get(input.threadId, input.handoffId ?? null, input.handoffId ?? null) as HandoffRow | undefined

  if (!nextRow) {
    return { action: 'none' }
  }

  const next = rowToHandoff(nextRow)
  const guard =
    nextRow.confirmed_at == null
      ? evaluateConsecutiveHandoffGuard(db, {
          threadId: input.threadId,
          fromAgentId: next.fromAgentId,
          toAgentId: next.toAgentId,
          nowMs: input.nowMs
        })
      : undefined

  if (guard && !guard.allowed) {
    const paused = setHandoffStatus(db, next.id, 'pending_confirm') ?? {
      ...next,
      status: 'pending_confirm' as const
    }
    return {
      action: 'pause',
      handoff: paused,
      guardReason: guard.reason ?? 'Consecutive handoff guard triggered. Approve to continue.'
    }
  }

  const dispatched = setHandoffStatus(db, next.id, 'dispatched', input.nowMs) ?? {
    ...next,
    status: 'dispatched' as const
  }
  return { action: 'dispatch', handoff: dispatched }
}

export function enqueuePublicationHandoff(
  db: DatabaseSync,
  threadId: string,
  sourceMessageId: string,
  agentId: string,
  target: Pick<Agent, 'id' | 'name'>,
  text: string,
  now: number
) {
  const deliveryId = randomUUID()
  db.prepare(`INSERT INTO handoff_events
    (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 'queued', ?)`).run(
    deliveryId,
    threadId,
    sourceMessageId,
    agentId,
    target.id,
    buildAgentPairKey(agentId, target.id),
    `@${target.name}`,
    text,
    now
  )
  return getHandoffById(db, deliveryId)
}
