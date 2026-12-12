import { randomUUID } from 'node:crypto'
import type {
  AgentAssetKind,
  AgentAssetOperation,
  AgentAssetRevision,
  AgentGrowthEvent,
  AgentGrowthEventKind,
  AgentGrowthTriggerSource
} from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import {
  GrowthTableStore,
  type DbRow,
  parseJson,
  camelizeRow,
  buildWhere,
  clampLimit
} from './growth-sql.js'
export interface RecordAssetRevisionInput {
  readonly projectId?: string | null
  readonly agentId?: string
  readonly assetKind: AgentAssetKind
  readonly assetKey: string
  readonly operation: AgentAssetOperation
  readonly beforeContent: string | null
  readonly afterContent: string | null
  readonly beforeScopeSummary?: string | null
  readonly afterScopeSummary?: string | null
}

export interface RecordGrowthEventInput {
  readonly id?: string
  readonly projectId: string | null
  readonly agentId: string
  readonly threadId?: string | null
  readonly kind: AgentGrowthEventKind
  readonly triggerSource: AgentGrowthTriggerSource
  readonly title: string
  readonly summary: string
  readonly metadata?: Record<string, unknown>
  readonly createdAt?: number
  readonly revisions?: readonly RecordAssetRevisionInput[]
}

export interface ListGrowthEventsOptions {
  readonly agentId?: string
  readonly projectId?: string
  readonly unreadOnly?: boolean
  readonly limit?: number
  readonly offset?: number
}

export interface GrowthEventPage {
  readonly events: AgentGrowthEvent[]
  readonly total: number
  readonly unreadCount: number
}

const EVENT_SKIP = new Set(['metadata_json', 'apply_owner_pid'])

function mapEventRow(row: DbRow): AgentGrowthEvent {
  const parsed = parseJson(row.metadata_json)
  const metadata =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  return { ...camelizeRow<AgentGrowthEvent>(row, EVENT_SKIP), metadata }
}

export class GrowthEventStore extends GrowthTableStore {
  recordGrowthEvent(input: RecordGrowthEventInput): AgentGrowthEvent {
    return this.insertGrowthEvent(input, false)
  }

  protected insertGrowthEvent(
    input: RecordGrowthEventInput,
    pendingApply: boolean
  ): AgentGrowthEvent {
    const {
      id = randomUUID(),
      createdAt = Date.now(),
      metadata = {},
      revisions = [],
      threadId = null,
      ...rest
    } = input
    withTransaction(this.db, () => {
      if (pendingApply) {
        const existing = this.db.prepare(
          `SELECT 1 FROM agent_asset_revisions r
           JOIN agent_growth_events e ON e.id = r.growth_event_id
           WHERE e.apply_owner_pid IS NOT NULL AND r.asset_kind = ? AND r.asset_key = ?
             AND CASE WHEN r.asset_kind = 'domain_map' THEN r.project_id = ? ELSE r.agent_id = ? END
           LIMIT 1`
        )
        for (const revision of revisions) {
          if (
            existing.get(
              revision.assetKind,
              revision.assetKey,
              revision.projectId ?? input.projectId,
              revision.agentId ?? input.agentId
            )
          ) {
            throw new Error(`Asset has a pending update: ${revision.assetKey}`)
          }
        }
      }
      this.insertRow('agent_growth_events', {
        id,
        ...rest,
        threadId,
        metadataJson: JSON.stringify(metadata),
        applyOwnerPid: pendingApply ? process.pid : null,
        createdAt
      })
      for (const revision of revisions) {
        this.insertRow('agent_asset_revisions', {
          ...revision,
          id: randomUUID(),
          growthEventId: id,
          projectId: revision.projectId ?? input.projectId,
          agentId: revision.agentId ?? input.agentId,
          createdAt
        })
      }
    })
    const row = this.db.prepare('SELECT * FROM agent_growth_events WHERE id = ?').get(id) as DbRow
    return mapEventRow(row)
  }

  findOpenTurnHotPathEvent(
    agentId: string,
    threadId: string,
    turnId: string
  ): AgentGrowthEvent | null {
    const row = this.db
      .prepare(
        `SELECT * FROM agent_growth_events
         WHERE kind = 'hot_path_update' AND agent_id = ? AND thread_id = ?
           AND reverted_at IS NULL AND apply_owner_pid IS NULL
           AND json_extract(metadata_json, '$.turnId') = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`
      )
      .get(agentId, threadId, turnId) as DbRow | undefined
    return row ? mapEventRow(row) : null
  }

  /** Appends revisions to an existing event so one turn's writes revert together. */
  appendRevisionsToEvent(
    eventId: string,
    patch: Pick<RecordGrowthEventInput, 'title' | 'summary' | 'metadata'>,
    revisions: readonly RecordAssetRevisionInput[],
    createdAt = Date.now()
  ): AgentGrowthEvent {
    const event = this.getGrowthEvent(eventId)
    if (!event) throw new Error(`Growth event not found: ${eventId}`)
    withTransaction(this.db, () => {
      this.db
        .prepare(
          'UPDATE agent_growth_events SET title = ?, summary = ?, metadata_json = ?, read_at = NULL WHERE id = ?'
        )
        .run(patch.title, patch.summary, JSON.stringify(patch.metadata ?? {}), eventId)
      for (const revision of revisions) {
        this.insertRow('agent_asset_revisions', {
          ...revision,
          id: randomUUID(),
          growthEventId: eventId,
          projectId: revision.projectId ?? event.projectId,
          agentId: revision.agentId ?? event.agentId,
          createdAt
        })
      }
    })
    return this.getGrowthEvent(eventId)!
  }

  getGrowthEvent(eventId: string): AgentGrowthEvent | null {
    const row = this.db
      .prepare('SELECT * FROM agent_growth_events WHERE id = ? AND apply_owner_pid IS NULL')
      .get(eventId) as DbRow | undefined
    return row ? mapEventRow(row) : null
  }

  listGrowthEvents(options: ListGrowthEventsOptions = {}): GrowthEventPage {
    const limit = clampLimit(options.limit, 50, 200)
    const offset = Math.max(0, options.offset ?? 0)
    const baseFilters = { agent_id: options.agentId, project_id: options.projectId }
    const pageFilter = buildWhere(
      baseFilters,
      options.unreadOnly ? 'apply_owner_pid IS NULL AND read_at IS NULL' : 'apply_owner_pid IS NULL'
    )
    const unreadFilter = buildWhere(baseFilters, 'apply_owner_pid IS NULL AND read_at IS NULL')
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_growth_events ${pageFilter.clause} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`
      )
      .all(...pageFilter.params, limit, offset) as DbRow[]
    return {
      events: rows.map(mapEventRow),
      total: this.countRows('agent_growth_events', pageFilter.clause, pageFilter.params),
      unreadCount: this.countRows('agent_growth_events', unreadFilter.clause, unreadFilter.params)
    }
  }

  listRevisionsForEvent(eventId: string): AgentAssetRevision[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM agent_asset_revisions WHERE growth_event_id = ? ORDER BY created_at ASC, rowid ASC'
      )
      .all(eventId) as DbRow[]
    return rows.map((row) => camelizeRow<AgentAssetRevision>(row))
  }

  markEventRead(eventId: string, readAt = Date.now()): AgentGrowthEvent | null {
    this.db
      .prepare('UPDATE agent_growth_events SET read_at = COALESCE(read_at, ?) WHERE id = ?')
      .run(readAt, eventId)
    return this.getGrowthEvent(eventId)
  }

  markAllEventsRead(
    filter: { agentId?: string; projectId?: string } = {},
    readAt = Date.now()
  ): number {
    const where = buildWhere(
      { agent_id: filter.agentId, project_id: filter.projectId },
      'apply_owner_pid IS NULL AND read_at IS NULL'
    )
    const result = this.db
      .prepare(`UPDATE agent_growth_events SET read_at = ? ${where.clause}`)
      .run(readAt, ...where.params)
    return Number(result.changes)
  }
}
