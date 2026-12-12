import { randomUUID } from 'node:crypto'
import type { SQLInputValue } from 'node:sqlite'
import type {
  LocalSkillUsage,
  LocalSkillScope,
  AgentGrowthTriggerSource,
  EngineKind,
  SystemAgentSession,
  SystemAgentSessionStatus,
  TokenUsage
} from '@cowoo/shared'
import {
  GrowthTableStore,
  type DbRow,
  camelizeRow,
  buildWhere,
  clampLimit,
  toSnake
} from './growth-sql.js'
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

function mapSystemSessionRow(row: DbRow): SystemAgentSession {
  const mapped = camelizeRow<SystemAgentSession & Record<string, unknown>>(row)
  const usage: TokenUsage = {}
  for (const key of USAGE_COLS) {
    if (mapped[key] !== null) usage[key] = mapped[key] as number
    delete mapped[key]
  }
  return { ...mapped, usage: Object.keys(usage).length > 0 ? usage : null }
}

export class GrowthUsageStore extends GrowthTableStore {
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
}
