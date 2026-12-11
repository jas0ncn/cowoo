/* oxlint-disable max-lines -- Consolidates five growth tables and asset revert under strict single-file ownership. */
import { randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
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
  readonly unavailableEventIds: string[]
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

function processHasExited(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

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

const EVENT_SKIP = new Set(['metadata_json', 'apply_owner_pid'])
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
  private assetMutationTail = Promise.resolve()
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

  withAssetMutation<T>(mutate: () => Promise<T>): Promise<T> {
    const result = this.assetMutationTail.then(mutate)
    this.assetMutationTail = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  recordGrowthEvent(input: RecordGrowthEventInput): AgentGrowthEvent {
    return this.insertGrowthEvent(input, false)
  }

  private insertGrowthEvent(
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

  applyAssetChanges(input: RecordGrowthEventInput): Promise<AgentGrowthEvent> {
    return this.withAssetMutation(() => this.applyPendingAssetChanges(input))
  }

  private async applyPendingAssetChanges(
    input: RecordGrowthEventInput,
    finish?: (pending: AgentGrowthEvent) => void
  ): Promise<AgentGrowthEvent> {
    for (const revision of input.revisions ?? []) {
      await this.requireUnchangedAsset({
        ...revision,
        projectId: revision.projectId ?? input.projectId,
        agentId: revision.agentId ?? input.agentId
      })
    }

    const pending = this.insertGrowthEvent(input, true)
    const revisions = this.listRevisionsForEvent(pending.id)
    const attempted: AgentAssetRevision[] = []
    try {
      for (const revision of revisions) {
        await this.requireUnchangedAsset(revision)
        attempted.push(revision)
        await this.writeAssetRevision(revision)
      }
      if (finish) {
        withTransaction(this.db, () => {
          finish(pending)
          this.deletePendingEvent(pending.id)
        })
      } else {
        this.db
          .prepare('UPDATE agent_growth_events SET apply_owner_pid = NULL WHERE id = ?')
          .run(pending.id)
      }
      return pending
    } catch (error) {
      try {
        await this.rollbackAssetChanges(pending.id, attempted)
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Asset write and recovery failed', {
          cause: rollbackError
        })
      }
      throw error
    }
  }

  async recoverPendingAssetChanges(): Promise<void> {
    const pending = this.db
      .prepare(
        'SELECT id, apply_owner_pid FROM agent_growth_events WHERE apply_owner_pid IS NOT NULL ORDER BY rowid DESC'
      )
      .all() as { id: string; apply_owner_pid: number }[]
    const claim = this.db.prepare(
      'UPDATE agent_growth_events SET apply_owner_pid = ? WHERE id = ? AND apply_owner_pid = ?'
    )
    for (const { id, apply_owner_pid: owner } of pending) {
      if (!processHasExited(owner)) continue
      if (claim.run(process.pid, id, owner).changes === 0) continue
      await this.rollbackAssetChanges(id, this.listRevisionsForEvent(id))
    }
  }

  private async rollbackAssetChanges(
    eventId: string,
    revisions: readonly AgentAssetRevision[]
  ): Promise<void> {
    const errors: unknown[] = []
    for (const revision of revisions.toReversed()) {
      try {
        const current = await this.readCurrentAssetContent(revision)
        if (current === revision.afterContent && current !== revision.beforeContent) {
          await this.writeAssetContent(revision, revision.beforeContent)
        }
        if (
          revision.afterScopeSummary != null &&
          revision.beforeScopeSummary != null &&
          this.readScopeSummary(revision.agentId) === revision.afterScopeSummary
        ) {
          this.writeScopeSummary(revision.agentId, revision.beforeScopeSummary)
        }
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, 'Could not restore all pending assets')
    withTransaction(this.db, () => this.deletePendingEvent(eventId))
  }

  private deletePendingEvent(eventId: string): void {
    this.db.prepare('DELETE FROM agent_asset_revisions WHERE growth_event_id = ?').run(eventId)
    this.db
      .prepare('DELETE FROM agent_growth_events WHERE id = ? AND apply_owner_pid IS NOT NULL')
      .run(eventId)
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

  async revertGrowthEvent(
    eventId: string,
    options?: RevertGrowthEventInput
  ): Promise<RevertGrowthEventResult> {
    return this.withAssetMutation(() => this.revertEvent(eventId, options))
  }

  private async revertEvent(
    eventId: string,
    options?: RevertGrowthEventInput
  ): Promise<RevertGrowthEventResult> {
    const event = this.getGrowthEvent(eventId)
    if (!event) throw new Error(`Growth event not found: ${eventId}`)
    if (event.revertedAt !== null) return { status: 'already_reverted', event }

    const revisions = this.listRevisionsForEvent(eventId).toReversed()
    if (revisions.length === 0) throw new Error('Growth event has no available revisions')
    const conflicts: RevertGrowthEventConflict[] = []
    const restore = new Map<string, RecordAssetRevisionInput>()
    for (const revision of revisions) {
      const { agentId, projectId, assetKind, assetKey } = revision
      const key = JSON.stringify([assetKind, assetKey, agentId, projectId])
      const existing = restore.get(key)
      const currentContent = existing
        ? existing.beforeContent
        : await this.readCurrentAssetContent(revision)
      const currentSummary =
        revision.afterScopeSummary == null
          ? undefined
          : (existing?.beforeScopeSummary ?? this.readScopeSummary(agentId))
      const contentConflict = !existing && currentContent !== revision.afterContent
      const summaryConflict =
        existing?.beforeScopeSummary == null &&
        currentSummary !== undefined &&
        currentSummary !== revision.afterScopeSummary
      if (contentConflict || summaryConflict) {
        conflicts.push({
          revisionId: revision.id,
          assetKind,
          assetKey,
          expectedContent: revision.afterContent,
          currentContent
        })
      }
      restore.set(key, {
        projectId,
        agentId,
        assetKind,
        assetKey,
        operation:
          revision.beforeContent === null
            ? 'delete'
            : currentContent === null
              ? 'create'
              : 'update',
        beforeContent: currentContent,
        afterContent: revision.beforeContent,
        beforeScopeSummary: currentSummary ?? existing?.beforeScopeSummary ?? null,
        afterScopeSummary: revision.beforeScopeSummary ?? existing?.afterScopeSummary ?? null
      })
    }

    if (conflicts.length > 0 && !options?.force) {
      return { status: 'conflict', event, conflicts }
    }

    await this.applyPendingAssetChanges(
      {
        projectId: event.projectId,
        agentId: event.agentId,
        threadId: event.threadId,
        kind: 'reverted',
        triggerSource: 'manual',
        title: event.title,
        summary: event.summary,
        revisions: [...restore.values()]
      },
      () => {
        const revertedAt = Date.now()
        this.db
          .prepare(
            'UPDATE agent_asset_revisions SET reverted_at = ? WHERE growth_event_id = ? AND reverted_at IS NULL'
          )
          .run(revertedAt, eventId)
        this.db
          .prepare('UPDATE agent_growth_events SET reverted_at = ? WHERE id = ?')
          .run(revertedAt, eventId)
      }
    )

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

  private async requireUnchangedAsset(
    revision: RecordAssetRevisionInput & { agentId: string; projectId: string | null }
  ): Promise<void> {
    const content = await this.readCurrentAssetContent(revision)
    if (
      content !== revision.beforeContent ||
      (revision.beforeScopeSummary != null &&
        this.readScopeSummary(revision.agentId) !== revision.beforeScopeSummary)
    ) {
      throw new Error(`Asset changed while preparing distillation: ${revision.assetKey}`)
    }
  }

  private readScopeSummary(agentId: string): string | null {
    const row = this.db.prepare('SELECT scope_summary FROM agents WHERE id = ?').get(agentId)
    return (row?.scope_summary as string | undefined) ?? null
  }

  private writeScopeSummary(agentId: string, summary: string): void {
    this.db
      .prepare('UPDATE agents SET scope_summary = ?, updated_at = ? WHERE id = ?')
      .run(summary, Date.now(), agentId)
  }

  private async readCurrentAssetContent(
    revision: Pick<AgentAssetRevision, 'assetKind' | 'assetKey' | 'agentId' | 'projectId'>
  ): Promise<string | null> {
    if (revision.assetKind === 'domain_map') {
      if (!revision.projectId) throw new Error('Domain map revision missing projectId')
      return this.domainMapStore.readSnapshot(revision.projectId)
    }
    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    switch (revision.assetKind) {
      case 'identity':
        return this.memoryStore.readIdentitySnapshot(agent)
      case 'memory_index':
        return this.memoryStore.readMemoryIndexSnapshot(agent)
      case 'memory_topic':
        return this.memoryStore.readTopicMemory(agent, revision.assetKey)
      case 'skill':
        return (await this.skillStore.readSkill(agent, revision.assetKey))?.content ?? null
    }
  }

  private async writeAssetRevision(revision: AgentAssetRevision): Promise<void> {
    if (revision.beforeContent !== revision.afterContent) {
      await this.writeAssetContent(revision, revision.afterContent)
    }
    if (revision.afterScopeSummary != null) {
      this.writeScopeSummary(revision.agentId, revision.afterScopeSummary)
    }
  }

  private async writeAssetContent(
    revision: AgentAssetRevision,
    content: string | null
  ): Promise<void> {
    if (revision.assetKind === 'domain_map') {
      if (!revision.projectId)
        throw new Error(`Domain map revision ${revision.id} missing projectId`)
      if (content === null) await this.domainMapStore.delete(revision.projectId)
      else await this.domainMapStore.write(revision.projectId, content)
      return
    }
    const agent = this.resolveAgent(revision.agentId, revision.projectId)
    if (content === null) {
      const dir = agentRootDir(this.paths, agent.scope, agent.id, agent.projectId)
      if (revision.assetKind === 'identity') {
        await unlink(join(dir, 'IDENTITY.md')).catch(ignoreMissing)
      } else if (revision.assetKind === 'memory_index') {
        await unlink(join(dir, 'memory', 'MEMORY.md')).catch(ignoreMissing)
      } else if (revision.assetKind === 'memory_topic') {
        await this.memoryStore.deleteTopicMemory(agent, revision.assetKey)
      } else {
        await this.skillStore.deleteSkill(agent, revision.assetKey)
      }
    } else if (revision.assetKind === 'identity') {
      await this.memoryStore.writeIdentity(agent, content)
    } else if (revision.assetKind === 'memory_index') {
      await this.memoryStore.writeMemoryIndex(agent, content)
    } else if (revision.assetKind === 'memory_topic') {
      await this.memoryStore.writeTopicMemory(agent, revision.assetKey, content)
    } else {
      await this.skillStore.writeSkill(agent, revision.assetKey, content)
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
           AND s.agent_id IN (
             SELECT agent_id FROM thread_distillation_state WHERE pending_signal_count > 0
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
