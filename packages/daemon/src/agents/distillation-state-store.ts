import { withTransaction } from '../db/row-mappers.js'
import { GrowthTableStore, type DbRow, parseJson, buildWhere, camelizeRow } from './growth-sql.js'
export interface ThreadDistillationState {
  readonly threadId: string
  readonly agentId: string
  readonly lastDistilledMessageId: string | null
  readonly lastDistilledAt: number | null
  readonly pendingSignalCount: number
  readonly pendingReasons: string[]
  readonly pendingReasonCounts: Record<string, number>
  readonly pendingSince: number | null
  readonly lastActivityAt: number
}

const DISTILL_SKIP = new Set(['pending_reasons_json'])
function mapDistillationRow(row: DbRow): ThreadDistillationState {
  const parsed = parseJson(row.pending_reasons_json)
  // v37 stored only unique reasons, while the separate column held the total.
  const entries = Array.isArray(parsed)
    ? parsed
        .filter((reason): reason is string => typeof reason === 'string')
        .map((reason) => [reason, 1] as const)
    : Object.entries(parsed && typeof parsed === 'object' ? parsed : {}).filter(
        (entry): entry is [string, number] => Number.isSafeInteger(entry[1]) && entry[1] > 0
      )
  return {
    ...camelizeRow<ThreadDistillationState>(row, DISTILL_SKIP),
    pendingReasons: entries.map(([reason]) => reason),
    pendingReasonCounts: Object.fromEntries(entries)
  }
}

export class DistillationStateStore extends GrowthTableStore {
  getDistillationState(threadId: string, agentId: string): ThreadDistillationState | null {
    const row = this.db
      .prepare('SELECT * FROM thread_distillation_state WHERE thread_id = ? AND agent_id = ?')
      .get(threadId, agentId) as DbRow | undefined
    return row ? mapDistillationRow(row) : null
  }

  listDistillationStatesForThread(threadId: string): ThreadDistillationState[] {
    const rows = this.db
      .prepare('SELECT * FROM thread_distillation_state WHERE thread_id = ? ORDER BY agent_id ASC')
      .all(threadId) as DbRow[]
    return rows.map(mapDistillationRow)
  }

  recordDistillationSignal(input: {
    readonly threadId: string
    readonly agentId: string
    readonly reason: string
    readonly activityAt?: number
  }): ThreadDistillationState {
    const activityAt = input.activityAt ?? Date.now()
    return withTransaction(this.db, () => {
      const prev = this.getDistillationState(input.threadId, input.agentId)
      const counts = prev?.pendingReasonCounts ?? {}
      const reasons = { ...counts, [input.reason]: (counts[input.reason] ?? 0) + 1 }
      this.insertRow(
        'thread_distillation_state',
        {
          threadId: input.threadId,
          agentId: input.agentId,
          pendingSignalCount: 1,
          pendingReasonsJson: JSON.stringify(reasons),
          pendingSince: activityAt,
          lastActivityAt: activityAt
        },
        'pending_signal_count = thread_distillation_state.pending_signal_count + 1, pending_reasons_json = excluded.pending_reasons_json, pending_since = COALESCE(thread_distillation_state.pending_since, excluded.pending_since), last_activity_at = excluded.last_activity_at'
      )
      return this.getDistillationState(input.threadId, input.agentId)!
    })
  }

  touchThreadActivity(threadId: string, agentId?: string, activityAt = Date.now()): void {
    const where = buildWhere({ thread_id: threadId, agent_id: agentId })
    this.db
      .prepare(`UPDATE thread_distillation_state SET last_activity_at = ? ${where.clause}`)
      .run(activityAt, ...where.params)
  }

  /**
   * Pending states of agents whose oldest pending signal is older than `pendingCutoff` and that
   * have not run an automatic distillation since `throttleCutoff`. Both inputs are persisted, so
   * the batch schedule survives daemon restarts.
   */
  listDueDistillationStates(pendingCutoff: number, throttleCutoff = 0): ThreadDistillationState[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM thread_distillation_state s
         WHERE s.pending_signal_count > 0
           AND s.thread_id NOT IN (SELECT id FROM threads WHERE hidden = 1)
           AND s.agent_id IN (
             SELECT agent_id FROM thread_distillation_state WHERE pending_signal_count > 0
               AND thread_id NOT IN (SELECT id FROM threads WHERE hidden = 1)
             GROUP BY agent_id HAVING MIN(COALESCE(pending_since, last_activity_at)) <= ?
           )
           AND NOT EXISTS (
             SELECT 1 FROM system_agent_sessions x
             WHERE x.agent_id = s.agent_id AND x.trigger_source != 'manual' AND x.started_at > ?
           )
         ORDER BY s.agent_id, COALESCE(s.pending_since, s.last_activity_at) ASC`
      )
      .all(pendingCutoff, throttleCutoff) as DbRow[]
    return rows.map(mapDistillationRow)
  }

  markDistilled(input: {
    readonly threadId: string
    readonly agentId: string
    readonly lastDistilledMessageId: string | null
    readonly distilledAt?: number
    readonly consumedState?: Pick<
      ThreadDistillationState,
      'pendingSignalCount' | 'pendingReasonCounts'
    > | null
  }): ThreadDistillationState {
    const { distilledAt = Date.now(), consumedState, ...rest } = input
    const current = this.getDistillationState(input.threadId, input.agentId)
    const consumedCount =
      consumedState === undefined
        ? (current?.pendingSignalCount ?? 0)
        : (consumedState?.pendingSignalCount ?? 0)
    const remainingCount = Math.max(0, (current?.pendingSignalCount ?? 0) - consumedCount)
    const remainingReasons =
      remainingCount === 0
        ? []
        : Object.entries(current?.pendingReasonCounts ?? {})
            .map(
              ([reason, count]) =>
                [reason, count - (consumedState?.pendingReasonCounts[reason] ?? 0)] as const
            )
            .filter(([, count]) => count > 0)
    this.insertRow(
      'thread_distillation_state',
      {
        ...rest,
        lastDistilledAt: distilledAt,
        pendingSignalCount: remainingCount,
        pendingReasonsJson: JSON.stringify(Object.fromEntries(remainingReasons)),
        pendingSince: remainingCount > 0 ? distilledAt : null,
        lastActivityAt: distilledAt
      },
      'last_distilled_message_id = excluded.last_distilled_message_id, last_distilled_at = excluded.last_distilled_at, pending_signal_count = excluded.pending_signal_count, pending_reasons_json = excluded.pending_reasons_json, pending_since = excluded.pending_since'
    )
    return this.getDistillationState(input.threadId, input.agentId)!
  }
}
