import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  formatSessionRefKey,
  type ExternalSessionSourceKind,
  type SessionTranscriptPage
} from '@cowoo/shared'
import { extractCodexTurns, parseCodexTimestampMs } from './codex-rollout-parser.js'
import { sqliteTableColumns, sqliteTableExists, withReadonlySqlite } from './readonly-sqlite.js'
import {
  deriveSessionTitle,
  getFileRevision,
  readJsonlRecords,
  sanitizeSessionText
} from './safe-jsonl-reader.js'
import {
  paginateTurns,
  searchTurnsInMemory,
  type ExternalProviderProbeResult,
  type ExternalSessionProvider,
  type RawExternalSessionRecord,
  type ReadTranscriptOptions,
  type SessionSearchHit
} from './session-provider-contract.js'

export interface CodexProviderOptions {
  readonly codexHomeDir?: string
}

function findLatestStateDb(codexHomeDir: string): string | null {
  if (!existsSync(codexHomeDir)) return null
  try {
    const candidates = readdirSync(codexHomeDir)
      .map((name) => {
        const match = name.match(/^state_(\d+)\.sqlite$/)
        return match ? { name, version: Number(match[1]) } : null
      })
      .filter((entry): entry is { name: string; version: number } => entry !== null)
      .toSorted((a, b) => b.version - a.version)
    return candidates[0] ? join(codexHomeDir, candidates[0].name) : null
  } catch {
    return null
  }
}

export class CodexSessionProvider implements ExternalSessionProvider {
  readonly group = 'codex' as const
  readonly sources = ['codex'] as const
  private readonly codexHomeDir: string

  constructor(options: CodexProviderOptions = {}) {
    this.codexHomeDir = options.codexHomeDir ?? join(homedir(), '.codex')
  }

  async probeStatus(): Promise<ExternalProviderProbeResult> {
    const dbPath = findLatestStateDb(this.codexHomeDir)
    const indexPath = join(this.codexHomeDir, 'session_index.jsonl')
    return {
      available: Boolean(dbPath) || existsSync(indexPath),
      paths: [dbPath ?? this.codexHomeDir],
      error: null
    }
  }

  async listRawSessions(): Promise<RawExternalSessionRecord[]> {
    const dbPath = findLatestStateDb(this.codexHomeDir)
    if (dbPath) {
      const rows = withReadonlySqlite(dbPath, (db) => {
        if (!sqliteTableExists(db, 'threads')) return []
        const cols = sqliteTableColumns(db, 'threads')
        const selectCols = [
          'id',
          cols.has('rollout_path') ? 'rollout_path' : "'' AS rollout_path",
          cols.has('cwd') ? 'cwd' : "'' AS cwd",
          cols.has('title') ? 'title' : "'' AS title",
          cols.has('name') ? 'name' : 'NULL AS name',
          cols.has('preview') ? 'preview' : "'' AS preview",
          cols.has('first_user_message') ? 'first_user_message' : "'' AS first_user_message",
          cols.has('created_at') ? 'created_at' : '0 AS created_at',
          cols.has('updated_at') ? 'updated_at' : '0 AS updated_at',
          cols.has('updated_at_ms') ? 'updated_at_ms' : 'NULL AS updated_at_ms',
          cols.has('originator') ? 'originator' : 'NULL AS originator',
          cols.has('has_user_event') ? 'has_user_event' : '1 AS has_user_event'
        ]
        const filters = ['1=1']
        if (cols.has('originator')) filters.push("COALESCE(LOWER(originator), '') != 'cowoo'")
        if (cols.has('source')) {
          filters.push(`CASE WHEN json_valid(source) THEN
            json_type(source, '$.subagent') IS NULL AND json_extract(source, '$') IS NOT 'subagent'
            ELSE COALESCE(LOWER(TRIM(source)), '') != 'subagent' END`)
        }
        if (cols.has('thread_source')) {
          filters.push("COALESCE(LOWER(TRIM(thread_source)), '') != 'subagent'")
        }
        if (sqliteTableColumns(db, 'thread_spawn_edges').has('child_thread_id')) {
          filters.push(
            'NOT EXISTS (SELECT 1 FROM thread_spawn_edges WHERE child_thread_id = threads.id)'
          )
        }
        return db
          .prepare(`SELECT ${selectCols.join(', ')} FROM threads WHERE ${filters.join(' AND ')}`)
          .all() as Array<Record<string, unknown>>
      })
      if (rows) {
        const results: RawExternalSessionRecord[] = []
        for (const row of rows) {
          const sessionId = String(row['id'] ?? '').trim()
          if (!sessionId) continue
          const rolloutPath = typeof row['rollout_path'] === 'string' ? row['rollout_path'] : ''
          if (Number(row['has_user_event'] ?? 1) === 0 && !rolloutPath) continue
          const updatedAt =
            parseCodexTimestampMs(row['updated_at_ms']) || parseCodexTimestampMs(row['updated_at'])
          const createdAt = parseCodexTimestampMs(row['created_at']) || updatedAt
          const explicitTitle =
            (typeof row['name'] === 'string' && row['name'].trim()) ||
            (typeof row['title'] === 'string' && row['title'].trim()) ||
            ''
          const firstMsg =
            (typeof row['first_user_message'] === 'string' && row['first_user_message']) ||
            (typeof row['preview'] === 'string' && row['preview']) ||
            ''
          const cwd = typeof row['cwd'] === 'string' && row['cwd'].trim() ? row['cwd'].trim() : ''
          results.push({
            source: 'codex',
            group: 'codex',
            sessionId,
            title: deriveSessionTitle(explicitTitle, firstMsg, updatedAt),
            preview: sanitizeSessionText(firstMsg).text.replace(/\s+/g, ' ').slice(0, 180),
            candidatePaths: cwd ? [cwd] : [],
            originator: typeof row['originator'] === 'string' ? row['originator'] : null,
            updatedAt,
            createdAt,
            turnCount: 1,
            hasArtifacts: false,
            transcriptPath: rolloutPath && existsSync(rolloutPath) ? rolloutPath : null
          })
        }
        return results
      }
    }

    const indexPath = join(this.codexHomeDir, 'session_index.jsonl')
    if (!existsSync(indexPath)) return []
    const records = await readJsonlRecords(indexPath)
    const fallback: RawExternalSessionRecord[] = []
    for (const raw of records) {
      if (!raw || typeof raw !== 'object') continue
      const rec = raw as Record<string, unknown>
      const sessionId = String(rec['id'] ?? '').trim()
      if (!sessionId) continue
      const updatedAt = parseCodexTimestampMs(rec['updated_at'])
      const name = typeof rec['thread_name'] === 'string' ? rec['thread_name'] : ''
      fallback.push({
        source: 'codex',
        group: 'codex',
        sessionId,
        title: deriveSessionTitle(name, '', updatedAt),
        preview: '',
        candidatePaths: [],
        updatedAt,
        createdAt: updatedAt,
        turnCount: 1,
        hasArtifacts: false,
        transcriptPath: null
      })
    }
    return fallback
  }

  private lookupThreadRow(sessionId: string) {
    const dbPath = findLatestStateDb(this.codexHomeDir)
    if (!dbPath) return null
    return withReadonlySqlite(dbPath, (db) => {
      if (!sqliteTableExists(db, 'threads')) return null
      const cols = sqliteTableColumns(db, 'threads')
      const nameCol = cols.has('name') ? 'name' : 'NULL AS name'
      const updatedMsCol = cols.has('updated_at_ms') ? 'updated_at_ms' : 'NULL AS updated_at_ms'
      const row = db
        .prepare(
          `SELECT rollout_path, cwd, title, ${nameCol}, created_at, updated_at, ${updatedMsCol} FROM threads WHERE id = ?`
        )
        .get(sessionId) as Record<string, unknown> | undefined
      if (!row) return null
      const rolloutPath =
        typeof row['rollout_path'] === 'string' && existsSync(row['rollout_path'])
          ? row['rollout_path']
          : null
      const updatedAt =
        parseCodexTimestampMs(row['updated_at_ms']) || parseCodexTimestampMs(row['updated_at'])
      const createdAt = parseCodexTimestampMs(row['created_at']) || updatedAt
      const explicitTitle =
        (typeof row['name'] === 'string' && row['name'].trim()) ||
        (typeof row['title'] === 'string' && row['title'].trim()) ||
        ''
      return {
        rolloutPath,
        cwd: typeof row['cwd'] === 'string' ? row['cwd'] : null,
        title: explicitTitle,
        updatedAt,
        createdAt
      }
    })
  }

  async readTranscript(
    _source: ExternalSessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null> {
    const meta = this.lookupThreadRow(sessionId)
    if (!meta || !meta.rolloutPath) return null
    const records = await readJsonlRecords(meta.rolloutPath)
    const turns = extractCodexTurns(records, options?.includeToolOutput ?? false)
    const page = paginateTurns(turns, options)
    const revision =
      (await getFileRevision(meta.rolloutPath)) ?? `${meta.updatedAt}:${turns.length}`
    const firstUser = turns.find((t) => t.role === 'user')?.content ?? ''
    return {
      summary: {
        source: 'codex',
        group: 'codex',
        sessionId,
        sessionKey: formatSessionRefKey({ source: 'codex', sessionId }),
        title: deriveSessionTitle(meta.title, firstUser, meta.updatedAt),
        preview: turns.at(-1)?.content.slice(0, 180) ?? '',
        cwd: meta.cwd,
        projectId: null,
        updatedAt: meta.updatedAt || turns.at(-1)?.timestamp || Date.now(),
        createdAt: meta.createdAt || turns[0]?.timestamp || Date.now(),
        turnCount: turns.length,
        hasArtifacts: false,
        available: true,
        archived: false
      },
      turns: page.slice,
      totalTurns: page.totalTurns,
      hasMoreOlder: page.hasMoreOlder,
      oldestTurnIndex: page.oldestTurnIndex,
      artifacts: [],
      revision
    }
  }

  async searchTranscript(
    source: ExternalSessionSourceKind,
    sessionId: string,
    query: string,
    limit = 10
  ): Promise<SessionSearchHit[]> {
    const page = await this.readTranscript(source, sessionId, { limit: 200 })
    return page ? searchTurnsInMemory(page.turns, query, limit) : []
  }

  async resolveWatchTarget(
    _source: ExternalSessionSourceKind,
    sessionId: string
  ): Promise<string | null> {
    return this.lookupThreadRow(sessionId)?.rolloutPath ?? null
  }
}
