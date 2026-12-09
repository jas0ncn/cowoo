import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  formatSessionRefKey,
  type ExternalSessionSourceKind,
  type SessionArtifactRef,
  type SessionTranscriptPage
} from '@cowoo/shared'
import {
  extractAntigravityTurns,
  parseAntigravityTimestampMs,
  parseAntigravityWorkspaceUris
} from './antigravity-transcript-parser.js'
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

interface AntigravityRootSpec {
  readonly source: 'antigravity-ide' | 'antigravity-cli'
  readonly rootDir: string
}

export interface AntigravityProviderOptions {
  readonly ideRootDir?: string
  readonly cliRootDir?: string
}

async function listBrainArtifacts(brainDir: string): Promise<SessionArtifactRef[]> {
  try {
    const entries = await readdir(brainDir, { withFileTypes: true })
    return entries
      .filter(
        (entry) => entry.isFile() && entry.name.endsWith('.md') && !entry.name.endsWith('.resolved')
      )
      .map((entry) => ({ name: entry.name, path: join(brainDir, entry.name) }))
      .toSorted((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

export class AntigravitySessionProvider implements ExternalSessionProvider {
  readonly group = 'antigravity' as const
  readonly sources = ['antigravity-ide', 'antigravity-cli'] as const
  private readonly roots: readonly AntigravityRootSpec[]

  constructor(options: AntigravityProviderOptions = {}) {
    const home = homedir()
    this.roots = [
      {
        source: 'antigravity-ide',
        rootDir: options.ideRootDir ?? join(home, '.gemini', 'antigravity')
      },
      {
        source: 'antigravity-cli',
        rootDir: options.cliRootDir ?? join(home, '.gemini', 'antigravity-cli')
      }
    ]
  }

  private rootFor(source: ExternalSessionSourceKind): AntigravityRootSpec | undefined {
    return this.roots.find((root) => root.source === source)
  }

  private transcriptPath(rootDir: string, sessionId: string, full = false): string {
    const file = full ? 'transcript_full.jsonl' : 'transcript.jsonl'
    return join(rootDir, 'brain', sessionId, '.system_generated', 'logs', file)
  }

  async probeStatus(): Promise<ExternalProviderProbeResult> {
    const paths = this.roots.map((r) => r.rootDir).filter((dir) => existsSync(dir))
    const hasDb = this.roots.some((r) => existsSync(join(r.rootDir, 'conversation_summaries.db')))
    return {
      available: hasDb || paths.length > 0,
      paths: paths.length > 0 ? paths : this.roots.map((r) => r.rootDir),
      error: null
    }
  }

  async listRawSessions(): Promise<RawExternalSessionRecord[]> {
    // Antigravity IDE and CLI mirror conversation_summaries rows for the same conversation_id,
    // while only one root typically owns the transcript.jsonl file on disk. Deduplicate by ID.
    const byId = new Map<string, { record: RawExternalSessionRecord; hasRawTitle: boolean }>()
    for (const root of this.roots) {
      const dbPath = join(root.rootDir, 'conversation_summaries.db')
      const rows = withReadonlySqlite(dbPath, (db) => {
        if (!sqliteTableExists(db, 'conversation_summaries')) return []
        const cols = sqliteTableColumns(db, 'conversation_summaries')
        const selectCols = [
          'conversation_id',
          cols.has('title') ? 'title' : "'' AS title",
          cols.has('preview') ? 'preview' : "'' AS preview",
          cols.has('step_count') ? 'step_count' : '0 AS step_count',
          cols.has('last_modified_time') ? 'last_modified_time' : "'' AS last_modified_time",
          cols.has('workspace_uris') ? 'workspace_uris' : "'' AS workspace_uris",
          cols.has('nesting_depth') ? 'nesting_depth' : '0 AS nesting_depth',
          cols.has('parent_conversation_id')
            ? 'parent_conversation_id'
            : "'' AS parent_conversation_id"
        ]
        return db
          .prepare(`SELECT ${selectCols.join(', ')} FROM conversation_summaries`)
          .all() as Array<Record<string, unknown>>
      })
      if (!rows) continue

      for (const row of rows) {
        const sessionId = String(row['conversation_id'] ?? '').trim()
        if (!sessionId) continue
        if (
          Number(row['nesting_depth'] ?? 0) > 0 ||
          String(row['parent_conversation_id'] ?? '').trim()
        ) {
          continue
        }
        const stepCount = Number(row['step_count'] ?? 0)
        const transcript = this.transcriptPath(root.rootDir, sessionId)
        const hasTranscript = existsSync(transcript)
        if (stepCount <= 0 && !hasTranscript) continue

        const updatedAt = parseAntigravityTimestampMs(row['last_modified_time'])
        const rawTitle = typeof row['title'] === 'string' ? row['title'].trim() : ''
        const rawPreview = typeof row['preview'] === 'string' ? row['preview'] : ''
        const record: RawExternalSessionRecord = {
          source: root.source,
          group: 'antigravity',
          sessionId,
          title: deriveSessionTitle(rawTitle, rawPreview, updatedAt),
          preview: sanitizeSessionText(rawPreview).text.replace(/\s+/g, ' ').slice(0, 180),
          candidatePaths: parseAntigravityWorkspaceUris(row['workspace_uris']),
          updatedAt,
          createdAt: updatedAt,
          turnCount: Math.max(1, stepCount),
          hasArtifacts: existsSync(join(root.rootDir, 'brain', sessionId)),
          transcriptPath: hasTranscript ? transcript : null
        }

        const existing = byId.get(sessionId)
        if (!existing) {
          byId.set(sessionId, { record, hasRawTitle: rawTitle.length > 0 })
          continue
        }
        const preferNew =
          (hasTranscript && !existing.record.transcriptPath) ||
          (hasTranscript === Boolean(existing.record.transcriptPath) &&
            ((rawTitle.length > 0 && !existing.hasRawTitle) ||
              (rawTitle.length > 0 === existing.hasRawTitle &&
                record.updatedAt > existing.record.updatedAt)))
        const winner = preferNew ? record : existing.record
        const loser = preferNew ? existing.record : record
        const winnerHasRawTitle = preferNew ? rawTitle.length > 0 : existing.hasRawTitle
        const loserHasRawTitle = preferNew ? existing.hasRawTitle : rawTitle.length > 0
        const mergedPaths = [...new Set([...winner.candidatePaths, ...loser.candidatePaths])]
        byId.set(sessionId, {
          hasRawTitle: winnerHasRawTitle || loserHasRawTitle,
          record: {
            ...winner,
            title: !winnerHasRawTitle && loserHasRawTitle ? loser.title : winner.title,
            candidatePaths: mergedPaths,
            updatedAt: Math.max(winner.updatedAt, loser.updatedAt),
            hasArtifacts: winner.hasArtifacts || loser.hasArtifacts
          }
        })
      }
    }
    return [...byId.values()].map((entry) => entry.record)
  }

  async searchSessionIdsByText(query: string, limit = 25): Promise<Set<string>> {
    const matched = new Set<string>()
    const trimmed = query.trim().replace(/["'*]/g, ' ')
    if (!trimmed) return matched
    for (const root of this.roots) {
      const dbPath = join(root.rootDir, 'conversation_summaries.db')
      const rows = withReadonlySqlite(dbPath, (db) => {
        if (!sqliteTableExists(db, 'conversations_fts')) return []
        return db
          .prepare(
            'SELECT DISTINCT conversation_id FROM conversations_fts WHERE conversations_fts MATCH ? LIMIT ?'
          )
          .all(`"${trimmed}"`, limit) as Array<{ conversation_id?: string }>
      })
      for (const row of rows ?? []) {
        if (row.conversation_id) matched.add(`${root.source}:${row.conversation_id}`)
      }
    }
    return matched
  }

  async readTranscript(
    source: ExternalSessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null> {
    const root = this.rootFor(source)
    if (!root) return null

    const dbPath = join(root.rootDir, 'conversation_summaries.db')
    const meta = withReadonlySqlite(dbPath, (db) => {
      if (!sqliteTableExists(db, 'conversation_summaries')) return null
      return db
        .prepare(
          'SELECT title, preview, last_modified_time, workspace_uris FROM conversation_summaries WHERE conversation_id = ?'
        )
        .get(sessionId) as Record<string, unknown> | undefined
    })

    const primaryPath = this.transcriptPath(root.rootDir, sessionId, options?.includeToolOutput)
    const fallbackPath = this.transcriptPath(root.rootDir, sessionId, false)
    const filePath = existsSync(primaryPath)
      ? primaryPath
      : existsSync(fallbackPath)
        ? fallbackPath
        : null
    if (!filePath && !meta) return null

    const records = filePath ? await readJsonlRecords(filePath) : []
    const turns = extractAntigravityTurns(records, options?.includeToolOutput ?? false)
    const page = paginateTurns(turns, options)
    const artifacts = await listBrainArtifacts(join(root.rootDir, 'brain', sessionId))
    const updatedAt =
      parseAntigravityTimestampMs(meta?.['last_modified_time']) ||
      turns.at(-1)?.timestamp ||
      Date.now()
    const revision =
      (filePath ? await getFileRevision(filePath) : null) ?? `${updatedAt}:${turns.length}`
    const firstUser =
      turns.find((t) => t.role === 'user')?.content ??
      (typeof meta?.['preview'] === 'string' ? meta['preview'] : '')
    const uris = parseAntigravityWorkspaceUris(meta?.['workspace_uris'])

    return {
      summary: {
        source,
        group: 'antigravity',
        sessionId,
        sessionKey: formatSessionRefKey({ source, sessionId }),
        title: deriveSessionTitle(
          typeof meta?.['title'] === 'string' ? meta['title'] : '',
          firstUser,
          updatedAt
        ),
        preview: turns.at(-1)?.content.slice(0, 180) ?? '',
        cwd: uris[0] ?? null,
        projectId: null,
        updatedAt,
        createdAt: turns[0]?.timestamp ?? updatedAt,
        turnCount: turns.length,
        hasArtifacts: artifacts.length > 0,
        available: true,
        archived: false
      },
      turns: page.slice,
      totalTurns: page.totalTurns,
      hasMoreOlder: page.hasMoreOlder,
      oldestTurnIndex: page.oldestTurnIndex,
      artifacts,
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
    source: ExternalSessionSourceKind,
    sessionId: string
  ): Promise<string | null> {
    const root = this.rootFor(source)
    if (!root) return null
    const candidate = this.transcriptPath(root.rootDir, sessionId, false)
    return existsSync(candidate) ? candidate : null
  }
}
