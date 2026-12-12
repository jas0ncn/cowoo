import { withTransaction } from '../db/row-mappers.js'
import type { DatabaseSync } from 'node:sqlite'
export interface PruneRetentionOptions {
  readonly now?: number
  readonly maxAgeMs?: number
  readonly maxGrowthEvents?: number
  readonly maxSystemSessions?: number
  readonly maxRevisionsPerAgent?: number
  readonly maxIdleStateAgeMs?: number
}

export interface PruneRetentionResult {
  readonly deletedRevisions: number
  readonly deletedGrowthEvents: number
  readonly deletedSystemSessions: number
  readonly deletedDistillationStates: number
  readonly unavailableEventIds: string[]
}

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_RETENTION_MAX_AGE_MS = 90 * DAY_MS
const DEFAULT_RETENTION_MAX_IDLE_STATE_AGE_MS = 30 * DAY_MS
const DEFAULT_MAX_GROWTH_EVENTS = 1000
const DEFAULT_MAX_SYSTEM_SESSIONS = 1000
const DEFAULT_MAX_REVISIONS_PER_AGENT = 100

export class GrowthRetention {
  constructor(private readonly db: DatabaseSync) {}
  private hasThreadsTable(): boolean {
    return Boolean(
      this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'threads'").get()
    )
  }

  private hasThreadArchivedAtColumn(): boolean {
    return Boolean(
      this.db.prepare("SELECT 1 FROM pragma_table_info('threads') WHERE name = 'archived_at'").get()
    )
  }

  pruneRetention(options: PruneRetentionOptions = {}): PruneRetentionResult {
    const now = options.now ?? Date.now()
    const maxAgeMs = Math.max(0, options.maxAgeMs ?? DEFAULT_RETENTION_MAX_AGE_MS)
    const maxGrowthEvents = Math.max(0, options.maxGrowthEvents ?? DEFAULT_MAX_GROWTH_EVENTS)
    const maxSystemSessions = Math.max(0, options.maxSystemSessions ?? DEFAULT_MAX_SYSTEM_SESSIONS)
    const maxRevisionsPerAgent = Math.max(
      0,
      options.maxRevisionsPerAgent ?? DEFAULT_MAX_REVISIONS_PER_AGENT
    )
    const maxIdleStateAgeMs = Math.max(
      0,
      options.maxIdleStateAgeMs ?? DEFAULT_RETENTION_MAX_IDLE_STATE_AGE_MS
    )

    const ageCutoff = now - maxAgeMs
    const idleStateCutoff = now - maxIdleStateAgeMs

    return withTransaction(this.db, () => {
      const growthEventsResult = this.db
        .prepare(
          `DELETE FROM agent_growth_events
           WHERE apply_owner_pid IS NULL AND (created_at < ?
              OR id NOT IN (
                SELECT id FROM agent_growth_events WHERE apply_owner_pid IS NULL
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?
              ))`
        )
        .run(ageCutoff, maxGrowthEvents)

      const orphanedRevisionsResult = this.db
        .prepare(
          `DELETE FROM agent_asset_revisions
           WHERE NOT EXISTS (
                SELECT 1 FROM agent_growth_events e
                WHERE e.id = agent_asset_revisions.growth_event_id
              )`
        )
        .run()

      const unavailable = this.db
        .prepare(
          `WITH ranked AS (
           SELECT r.growth_event_id, r.created_at, ROW_NUMBER() OVER (
             PARTITION BY r.agent_id ORDER BY r.created_at DESC, r.rowid DESC
           ) AS rn
           FROM agent_asset_revisions r
           JOIN agent_growth_events e ON e.id = r.growth_event_id
           WHERE e.apply_owner_pid IS NULL
         )
         UPDATE agent_growth_events
         SET metadata_json = json_set(metadata_json, '$.revisionsPruned', json('true'))
         WHERE id IN (
           SELECT growth_event_id FROM ranked WHERE created_at < ? OR rn > ?
         )
         RETURNING id`
        )
        .all(ageCutoff, maxRevisionsPerAgent) as { id: string }[]
      const cappedRevisionsResult = this.db
        .prepare(
          `DELETE FROM agent_asset_revisions WHERE growth_event_id IN (
           SELECT id FROM agent_growth_events
           WHERE apply_owner_pid IS NULL AND json_extract(metadata_json, '$.revisionsPruned') = 1
         )`
        )
        .run()

      const systemSessionsResult = this.db
        .prepare(
          `DELETE FROM system_agent_sessions
           WHERE status != 'running'
             AND (
               started_at < ?
               OR id NOT IN (
                 SELECT id FROM system_agent_sessions
                 WHERE status != 'running'
                 ORDER BY started_at DESC, rowid DESC
                 LIMIT ?
               )
             )`
        )
        .run(ageCutoff, maxSystemSessions)

      let deletedDistillationStates = 0
      if (this.hasThreadsTable()) {
        const archivedExpr = this.hasThreadArchivedAtColumn()
          ? "(t.status = 'archived' OR t.archived_at IS NOT NULL)"
          : "t.status = 'archived'"
        const distillationStatesResult = this.db
          .prepare(
            `DELETE FROM thread_distillation_state
             WHERE NOT EXISTS (
               SELECT 1 FROM threads t
               WHERE t.id = thread_distillation_state.thread_id
             )
                OR (
                  pending_signal_count = 0
                  AND last_activity_at < ?
                  AND EXISTS (
                    SELECT 1 FROM threads t
                    WHERE t.id = thread_distillation_state.thread_id
                      AND ${archivedExpr}
                  )
                )`
          )
          .run(idleStateCutoff)
        deletedDistillationStates = Number(distillationStatesResult.changes)
      }

      return {
        deletedRevisions:
          Number(orphanedRevisionsResult.changes) + Number(cappedRevisionsResult.changes),
        deletedGrowthEvents: Number(growthEventsResult.changes),
        deletedSystemSessions: Number(systemSessionsResult.changes),
        deletedDistillationStates,
        unavailableEventIds: unavailable.map(({ id }) => id)
      }
    })
  }
}
