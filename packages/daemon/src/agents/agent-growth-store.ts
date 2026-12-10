/* oxlint-disable max-lines -- Consolidates five growth tables and asset revert under strict single-file ownership. */
import { randomUUID } from 'node:crypto'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type {
  Agent,
  AgentAssetKind,
  AgentAssetOperation,
  AgentAssetRevision,
  AgentGrowthEvent,
  AgentGrowthEventKind,
  AgentGrowthTriggerSource,
  EngineKind,
  LocalSkillScope,
  LocalSkillUsage,
  RevertGrowthEventConflict,
  RevertGrowthEventInput,
  RevertGrowthEventResult,
  SystemAgentSession,
  SystemAgentSessionStatus,
  TokenUsage
} from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import { agentRootDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { AgentMemoryStore } from './agent-memory-store.js'
import { AgentSkillStore } from './agent-skill-store.js'
import { ProjectDomainMapStore } from './project-domain-map-store.js'

type GrowthAgent = Pick<Agent, 'id' | 'scope' | 'projectId'>
type DbRow = Record<string, unknown>

export interface RecordAssetRevisionInput {
  readonly projectId?: string | null
  readonly agentId?: string
  readonly assetKind: AgentAssetKind
  readonly assetKey: string
  readonly operation: AgentAssetOperation
  readonly beforeContent: string | null
  readonly afterContent: string | null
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

export interface ThreadDistillationState {
  readonly threadId: string
  readonly agentId: string
  readonly lastDistilledMessageId: string | null
  readonly lastDistilledAt: number | null
  readonly pendingSignalCount: number
  readonly pendingReasons: string[]
  readonly lastActivityAt: number
}

export interface IncrementSkillUsageInput {
  readonly skillKey: string
  readonly skillName: string
  readonly skillScope: LocalSkillScope
  readonly ownerAgentId?: string | null
  readonly usedByAgentId?: string | null
  readonly threadId?: string | null
  readonly usedAt?: number
}

export interface CreateSystemSessionInput {
  readonly id?: string
  readonly purpose: string
  readonly triggerSource: AgentGrowthTriggerSource
  readonly projectId?: string | null
  readonly agentId: string
  readonly threadId?: string | null
  readonly engine: EngineKind
  readonly model?: string | null
  readonly nativeSessionId?: string | null
  readonly startedAt?: number
}

export type UpdateSystemSessionPatch = Partial<
  Pick<
    SystemAgentSession,
    | 'status'
    | 'engine'
    | 'model'
    | 'nativeSessionId'
    | 'usage'
    | 'completedAt'
    | 'durationMs'
    | 'errorMessage'
    | 'growthEventId'
  >
>

export interface ListSystemSessionsOptions {
  readonly agentId?: string
  readonly projectId?: string
  readonly status?: SystemAgentSessionStatus
  readonly purpose?: string
  readonly limit?: number
  readonly offset?: number
}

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
}

export interface AgentGrowthStoreOptions {
  readonly memoryStore?: AgentMemoryStore
  readonly domainMapStore?: ProjectDomainMapStore
  readonly skillStore?: AgentSkillStore
  readonly resolveAgent?: (agentId: string, projectId: string | null) => GrowthAgent
}

const USAGE_COLS = [
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'contextTokens',
  'costUsd'
] as const
const SESSION_COLS = [
  'status',
  'engine',
  'model',
  'nativeSessionId',
  'completedAt',
  'durationMs',
  'errorMessage',
  'growthEventId'
] as const

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_RETENTION_MAX_AGE_MS = 90 * DAY_MS
const DEFAULT_RETENTION_MAX_IDLE_STATE_AGE_MS = 30 * DAY_MS
const DEFAULT_MAX_GROWTH_EVENTS = 1000
const DEFAULT_MAX_SYSTEM_SESSIONS = 1000
const DEFAULT_MAX_REVISIONS_PER_AGENT = 100

const toSnake = (key: string): string => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const clampLimit = (val: number | undefined, fallback: number, max: number): number =>
  Math.max(1, Math.min(max, val ?? fallback))

function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  return null
}

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function camelizeRow<T>(row: DbRow, skipKeys?: ReadonlySet<string>): T {
  const out: DbRow = {}
  for (const [key, value] of Object.entries(row)) {
    if (skipKeys?.has(key)) continue
    out[key.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())] = value ?? null
  }
  return out as T
}

const EVENT_SKIP = new Set(['metadata_json'])
const DISTILL_SKIP = new Set(['pending_reasons_json'])

function mapEventRow(row: DbRow): AgentGrowthEvent {
  const parsed = parseJson(row.metadata_json)
  const metadata =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  return { ...camelizeRow<AgentGrowthEvent>(row, EVENT_SKIP), metadata }
}

function mapDistillationRow(row: DbRow): ThreadDistillationState {
  const parsed = parseJson(row.pending_reasons_json)
  const pendingReasons = Array.isArray(parsed)
    ? parsed.filter((value): value is string => typeof value === 'string')
    : []
  return { ...camelizeRow<ThreadDistillationState>(row, DISTILL_SKIP), pendingReasons }
}

function mapSystemSessionRow(row: DbRow): SystemAgentSession {
  const mapped = camelizeRow<SystemAgentSession & Record<string, unknown>>(row)
  const usage: TokenUsage = {}
  for (const key of USAGE_COLS) {
    if (mapped[key] !== null) usage[key] = mapped[key] as number
    delete mapped[key]
  }
  return { ...mapped, usage: Object.keys(usage).length > 0 ? usage : null }
}

function buildWhere(
  filters: Record<string, SQLInputValue | undefined>,
  extraLiteral?: string
): { clause: string; params: SQLInputValue[] } {
  const parts: string[] = []
  const params: SQLInputValue[] = []
  for (const [column, value] of Object.entries(filters)) {
    if (value !== undefined) {
      parts.push(`${column} = ?`)
      params.push(value)
    }
  }
  if (extraLiteral) parts.push(extraLiteral)
  return { clause: parts.length > 0 ? `WHERE ${parts.join(' AND ')}` : '', params }
}

export class AgentGrowthStore {
  private readonly memoryStore: AgentMemoryStore
  private readonly domainMapStore: ProjectDomainMapStore
  private readonly skillStore: AgentSkillStore
  private readonly customResolveAgent?: AgentGrowthStoreOptions['resolveAgent']

  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    options?: AgentGrowthStoreOptions
  ) {
    this.memoryStore = options?.memoryStore ?? new AgentMemoryStore(paths)
    this.domainMapStore = options?.domainMapStore ?? new ProjectDomainMapStore(paths)
    this.skillStore = options?.skillStore ?? new AgentSkillStore(paths)
    this.customResolveAgent = options?.resolveAgent
  }

  private countRows(table: string, clause: string, params: SQLInputValue[]): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM ${table} ${clause}`)
      .get(...params) as {
      count: number
    }
    return row.count
  }

  private insertRow(
    table: string,
    row: Record<string, SQLInputValue>,
    conflictClause?: string
  ): void {
    const columns = Object.keys(row).map(toSnake)
    const placeholders = columns.map(() => '?').join(', ')
    const suffix = conflictClause ? ` ON CONFLICT DO UPDATE SET ${conflictClause}` : ''
    this.db
      .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})${suffix}`)
      .run(...Object.values(row))
  }

  recordGrowthEvent(input: RecordGrowthEventInput): AgentGrowthEvent {
    const id = input.id ?? randomUUID()
    const createdAt = input.createdAt ?? Date.now()
    const { metadata = {}, revisions = [], threadId = null, ...rest } = input
    withTransaction(this.db, () => {
      this.insertRow('agent_growth_events', {
        id,
        ...rest,
        threadId,
        metadataJson: JSON.stringify(metadata),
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
    return this.getGrowthEvent(id)!
  }

  getGrowthEvent(eventId: string): AgentGrowthEvent | null {
    const row = this.db.prepare('SELECT * FROM agent_growth_events WHERE id = ?').get(eventId) as
      | DbRow
      | undefined
    return row ? mapEventRow(row) : null
  }

  listGrowthEvents(options: ListGrowthEventsOptions = {}): GrowthEventPage {
    const limit = clampLimit(options.limit, 50, 200)
    const offset = Math.max(0, options.offset ?? 0)
    const baseFilters = { agent_id: options.agentId, project_id: options.projectId }
    const pageFilter = buildWhere(baseFilters, options.unreadOnly ? 'read_at IS NULL' : undefined)
    const unreadFilter = buildWhere(baseFilters, 'read_at IS NULL')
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
      'read_at IS NULL'
    )
    const result = this.db
      .prepare(`UPDATE agent_growth_events SET read_at = ? ${where.clause}`)
      .run(readAt, ...where.params)
    return Number(result.changes)
  }

  async revertGrowthEvent(
    eventId: string,
    options?: RevertGrowthEventInput
  ): Promise<RevertGrowthEventResult> {
    const event = this.getGrowthEvent(eventId)
    if (!event) throw new Error(`Growth event not found: ${eventId}`)
    if (event.revertedAt !== null) return { status: 'already_reverted', event }

    const revisions = this.listRevisionsForEvent(eventId).toReversed()
    const conflicts: RevertGrowthEventConflict[] = []
    for (const revision of revisions) {
      const currentContent = await this.readCurrentAssetContent(revision)
      if (currentContent !== revision.afterContent) {
        conflicts.push({
          revisionId: revision.id,
          assetKind: revision.assetKind,
          assetKey: revision.assetKey,
          expectedContent: revision.afterContent,
          currentContent
        })
      }
    }

    if (conflicts.length > 0 && !options?.force) {
      return { status: 'conflict', event, conflicts }
    }

    for (const revision of revisions) {
      await this.restoreAssetRevision(revision)
    }

    const revertedAt = Date.now()
    withTransaction(this.db, () => {
      this.db
        .prepare(
          'UPDATE agent_asset_revisions SET reverted_at = ? WHERE growth_event_id = ? AND reverted_at IS NULL'
        )
        .run(revertedAt, eventId)
      this.db
        .prepare('UPDATE agent_growth_events SET reverted_at = ? WHERE id = ?')
        .run(revertedAt, eventId)
    })

    return {
      status: 'reverted',
      event: this.getGrowthEvent(eventId)!,
      revertedRevisionIds: revisions.map((revision) => revision.id)
    }
  }

  private resolveAgent(agentId: string, projectId: string | null): GrowthAgent {
    if (this.customResolveAgent) return this.customResolveAgent(agentId, projectId)
    try {
      const row = this.db
        .prepare('SELECT id, scope, project_id FROM agents WHERE id = ?')
        .get(agentId) as DbRow | undefined
      if (row) {
        return {
          id: row.id as string,
          scope: row.scope as Agent['scope'],
          projectId: (row.project_id as string | null) ?? null
        }
      }
    } catch {
      // Minimal test databases may run only the growth migration without core tables.
    }
    return { id: agentId, scope: projectId ? 'project' : 'global', projectId }
  }

  private async readCurrentAssetContent(revision: AgentAssetRevision): Promise<string | null> {
    if (revision.assetKind === 'domain_map') {
      if (!revision.projectId)
        throw new Error(`Domain map revision ${revision.id} missing projectId`)
      const { content, updatedAt } = await this.domainMapStore.readWithMetadata(revision.projectId)
      return updatedAt === null ? null : content
    }
    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    const dir = agentRootDir(this.paths, agent.scope, agent.id, agent.projectId)
    if (revision.assetKind === 'identity') {
      return readFile(join(dir, 'IDENTITY.md'), 'utf8').catch(ignoreMissing)
    }
    if (revision.assetKind === 'memory_index') {
      return readFile(join(dir, 'memory', 'MEMORY.md'), 'utf8').catch(ignoreMissing)
    }
    if (revision.assetKind === 'memory_topic') {
      return this.memoryStore.readTopicMemory(agent, revision.assetKey)
    }
    return (await this.skillStore.readSkill(agent, revision.assetKey))?.content ?? null
  }

  private async restoreAssetRevision(revision: AgentAssetRevision): Promise<void> {
    if (revision.assetKind === 'domain_map') {
      if (!revision.projectId)
        throw new Error(`Domain map revision ${revision.id} missing projectId`)
      if (revision.beforeContent === null) {
        await this.domainMapStore.delete(revision.projectId)
      } else {
        await this.domainMapStore.write(revision.projectId, revision.beforeContent)
      }
      return
    }
    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    const dir = agentRootDir(this.paths, agent.scope, agent.id, agent.projectId)
    if (revision.beforeContent === null) {
      if (revision.assetKind === 'identity') {
        await unlink(join(dir, 'IDENTITY.md')).catch(ignoreMissing)
      } else if (revision.assetKind === 'memory_index') {
        await unlink(join(dir, 'memory', 'MEMORY.md')).catch(ignoreMissing)
      } else if (revision.assetKind === 'memory_topic') {
        await this.memoryStore.deleteTopicMemory(agent, revision.assetKey)
      } else {
        await this.skillStore.deleteSkill(agent, revision.assetKey)
      }
      return
    }
    if (revision.assetKind === 'identity') {
      await this.memoryStore.writeIdentity(agent, revision.beforeContent)
    } else if (revision.assetKind === 'memory_index') {
      await this.memoryStore.writeMemoryIndex(agent, revision.beforeContent)
    } else if (revision.assetKind === 'memory_topic') {
      await this.memoryStore.writeTopicMemory(agent, revision.assetKey, revision.beforeContent)
    } else {
      await this.skillStore.writeSkill(agent, revision.assetKey, {
        content: revision.beforeContent
      })
    }
  }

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
      const reasons = prev?.pendingReasons.includes(input.reason)
        ? prev.pendingReasons
        : [...(prev?.pendingReasons ?? []), input.reason]
      this.insertRow(
        'thread_distillation_state',
        {
          threadId: input.threadId,
          agentId: input.agentId,
          pendingSignalCount: 1,
          pendingReasonsJson: JSON.stringify(reasons),
          lastActivityAt: activityAt
        },
        'pending_signal_count = thread_distillation_state.pending_signal_count + 1, pending_reasons_json = excluded.pending_reasons_json, last_activity_at = excluded.last_activity_at'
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

  listDueDistillationStates(cutoffActivityAt: number, limit = 20): ThreadDistillationState[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM thread_distillation_state WHERE pending_signal_count > 0 AND last_activity_at <= ? ORDER BY last_activity_at ASC LIMIT ?'
      )
      .all(cutoffActivityAt, clampLimit(limit, 20, 200)) as DbRow[]
    return rows.map(mapDistillationRow)
  }

  markDistilled(input: {
    readonly threadId: string
    readonly agentId: string
    readonly lastDistilledMessageId: string | null
    readonly distilledAt?: number
  }): ThreadDistillationState {
    const { distilledAt = Date.now(), ...rest } = input
    this.insertRow(
      'thread_distillation_state',
      {
        ...rest,
        lastDistilledAt: distilledAt,
        pendingSignalCount: 0,
        pendingReasonsJson: '[]',
        lastActivityAt: distilledAt
      },
      "last_distilled_message_id = excluded.last_distilled_message_id, last_distilled_at = excluded.last_distilled_at, pending_signal_count = 0, pending_reasons_json = '[]'"
    )
    return this.getDistillationState(input.threadId, input.agentId)!
  }

  incrementSkillUsage(input: IncrementSkillUsageInput): LocalSkillUsage {
    const now = input.usedAt ?? Date.now()
    this.insertRow(
      'local_skill_usage',
      {
        skillKey: input.skillKey,
        skillName: input.skillName,
        skillScope: input.skillScope,
        ownerAgentId: input.ownerAgentId ?? null,
        useCount: 1,
        lastUsedAt: now,
        lastUsedByAgentId: input.usedByAgentId ?? null,
        lastThreadId: input.threadId ?? null,
        createdAt: now
      },
      'skill_name = excluded.skill_name, use_count = local_skill_usage.use_count + 1, last_used_at = excluded.last_used_at, last_used_by_agent_id = excluded.last_used_by_agent_id, last_thread_id = excluded.last_thread_id'
    )
    const row = this.db
      .prepare('SELECT * FROM local_skill_usage WHERE skill_key = ?')
      .get(input.skillKey) as DbRow
    return camelizeRow<LocalSkillUsage>(row)
  }

  listSkillUsage(
    filter: {
      readonly scope?: LocalSkillScope
      readonly ownerAgentId?: string
      readonly limit?: number
    } = {}
  ): LocalSkillUsage[] {
    const where = buildWhere({ skill_scope: filter.scope, owner_agent_id: filter.ownerAgentId })
    const rows = this.db
      .prepare(
        `SELECT * FROM local_skill_usage ${where.clause} ORDER BY use_count DESC, last_used_at DESC, skill_key ASC LIMIT ?`
      )
      .all(...where.params, clampLimit(filter.limit, 200, 500)) as DbRow[]
    return rows.map((row) => camelizeRow<LocalSkillUsage>(row))
  }

  createSystemSession(input: CreateSystemSessionInput): SystemAgentSession {
    const id = input.id ?? randomUUID()
    this.insertRow('system_agent_sessions', {
      projectId: null,
      threadId: null,
      model: null,
      nativeSessionId: null,
      startedAt: Date.now(),
      ...input,
      id,
      status: 'running'
    })
    return this.getSystemSession(id)!
  }

  updateSystemSession(id: string, patch: UpdateSystemSessionPatch): SystemAgentSession | null {
    const prev = this.getSystemSession(id)
    if (!prev) return null
    const next: SystemAgentSession = {
      ...prev,
      ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
    }
    const isTerminal =
      next.status === 'done' || next.status === 'error' || next.status === 'cancelled'
    if (patch.completedAt === undefined && isTerminal && prev.completedAt === null) {
      next.completedAt = Date.now()
    }
    if (patch.durationMs === undefined && next.completedAt !== null) {
      next.durationMs = Math.max(0, next.completedAt - prev.startedAt)
    }
    const vals: SQLInputValue[] = [
      ...SESSION_COLS.map((key) => next[key] as SQLInputValue),
      ...USAGE_COLS.map((key) => next.usage?.[key] ?? null),
      id
    ]
    const sets = [...SESSION_COLS, ...USAGE_COLS].map((key) => `${toSnake(key)} = ?`).join(', ')
    this.db.prepare(`UPDATE system_agent_sessions SET ${sets} WHERE id = ?`).run(...vals)
    return this.getSystemSession(id)
  }

  getSystemSession(id: string): SystemAgentSession | null {
    const row = this.db.prepare('SELECT * FROM system_agent_sessions WHERE id = ?').get(id) as
      | DbRow
      | undefined
    return row ? mapSystemSessionRow(row) : null
  }

  listSystemSessions(options: ListSystemSessionsOptions = {}): {
    readonly sessions: SystemAgentSession[]
    readonly total: number
  } {
    const limit = clampLimit(options.limit, 50, 200)
    const offset = Math.max(0, options.offset ?? 0)
    const where = buildWhere({
      agent_id: options.agentId,
      project_id: options.projectId,
      status: options.status,
      purpose: options.purpose
    })
    const rows = this.db
      .prepare(
        `SELECT * FROM system_agent_sessions ${where.clause} ORDER BY started_at DESC, rowid DESC LIMIT ? OFFSET ?`
      )
      .all(...where.params, limit, offset) as DbRow[]
    return {
      sessions: rows.map(mapSystemSessionRow),
      total: this.countRows('system_agent_sessions', where.clause, where.params)
    }
  }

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
           WHERE created_at < ?
              OR id NOT IN (
                SELECT id FROM agent_growth_events
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?
              )`
        )
        .run(ageCutoff, maxGrowthEvents)

      const expiredOrOrphanedRevisionsResult = this.db
        .prepare(
          `DELETE FROM agent_asset_revisions
           WHERE created_at < ?
              OR NOT EXISTS (
                SELECT 1 FROM agent_growth_events e
                WHERE e.id = agent_asset_revisions.growth_event_id
              )`
        )
        .run(ageCutoff)

      const cappedRevisionsResult = this.db
        .prepare(
          `DELETE FROM agent_asset_revisions
           WHERE id IN (
             SELECT id FROM (
               SELECT id, ROW_NUMBER() OVER (PARTITION BY agent_id ORDER BY created_at DESC, rowid DESC) AS rn
               FROM agent_asset_revisions
             )
             WHERE rn > ?
           )`
        )
        .run(maxRevisionsPerAgent)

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
          Number(expiredOrOrphanedRevisionsResult.changes) + Number(cappedRevisionsResult.changes),
        deletedGrowthEvents: Number(growthEventsResult.changes),
        deletedSystemSessions: Number(systemSessionsResult.changes),
        deletedDistillationStates
      }
    })
  }
}
