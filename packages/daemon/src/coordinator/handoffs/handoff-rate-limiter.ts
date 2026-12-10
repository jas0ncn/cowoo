import {
  buildAgentPairKey,
  HANDOFF_RATE_LIMIT_WINDOWS,
  type HandoffRateLimitWindow
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'

export interface HandoffGuardEvaluation {
  readonly allowed: boolean
  readonly pairKey: string
  readonly violatedWindow?: HandoffRateLimitWindow
  readonly consecutiveCount?: number
  readonly reason?: string
}

export function evaluateConsecutiveHandoffGuard(
  db: DatabaseSync,
  input: {
    readonly threadId: string
    readonly fromAgentId: string
    readonly toAgentId: string
    readonly nowMs?: number
    readonly windows?: readonly HandoffRateLimitWindow[]
  }
): HandoffGuardEvaluation {
  const nowMs = input.nowMs ?? Date.now()
  const windows = input.windows ?? HANDOFF_RATE_LIMIT_WINDOWS
  const pairKey = buildAgentPairKey(input.fromAgentId, input.toAgentId)

  const lastHumanRow = db
    .prepare(
      `SELECT MAX(created_at) AS last_user_at
       FROM messages
       WHERE thread_id = ? AND sender_type = 'user'`
    )
    .get(input.threadId) as { last_user_at: number | null } | undefined

  const baselineMs = lastHumanRow?.last_user_at ?? 0

  for (const rule of windows) {
    const windowFloorMs = Math.max(baselineMs, nowMs - rule.windowMs)
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM handoff_events
         WHERE thread_id = ?
           AND pair_key = ?
           AND status = 'dispatched'
           AND COALESCE(dispatched_at, created_at) > ?
           AND COALESCE(dispatched_at, created_at) <= ?`
      )
      .get(input.threadId, pairKey, windowFloorMs, nowMs) as { count: number }

    if (row.count >= rule.maxConsecutive) {
      return {
        allowed: false,
        pairKey,
        violatedWindow: rule,
        consecutiveCount: row.count,
        reason: `Consecutive handoffs between ${pairKey} reached ${row.count}/${rule.maxConsecutive} within ${rule.label}`
      }
    }
  }

  return { allowed: true, pairKey }
}
