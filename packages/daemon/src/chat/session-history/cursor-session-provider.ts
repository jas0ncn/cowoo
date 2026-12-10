import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  formatSessionRefKey,
  type ExternalSessionSourceKind,
  type SessionTranscriptPage
} from '@cowoo/shared'
import {
  decodeCursorFolderUri,
  encodeCursorProjectSlug,
  extractCursorJsonlTurns,
  readCursorDiskKvTurns
} from './cursor-transcript-parser.js'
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

export interface CursorProviderOptions {
  readonly cursorUserDir?: string
  readonly cursorProjectsDir?: string
}

function defaultCursorUserDir(): string {
  const home = homedir()
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Cursor', 'User')
  }
  if (process.platform === 'win32') {
    return join(process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), 'Cursor', 'User')
  }
  return join(home, '.config', 'Cursor', 'User')
}

export class CursorSessionProvider implements ExternalSessionProvider {
  readonly group = 'cursor' as const
  readonly sources = ['cursor'] as const
  private readonly cursorUserDir: string
  private readonly cursorProjectsDir: string
  private workspaceMapCache: {
    readonly loadedAt: number
    readonly map: Map<string, string>
  } | null = null

  constructor(options: CursorProviderOptions = {}) {
    this.cursorUserDir = options.cursorUserDir ?? defaultCursorUserDir()
    this.cursorProjectsDir = options.cursorProjectsDir ?? join(homedir(), '.cursor', 'projects')
  }

  private get stateDbPath(): string {
    return join(this.cursorUserDir, 'globalStorage', 'state.vscdb')
  }

  private get searchDbPath(): string {
    return join(this.cursorUserDir, 'globalStorage', 'conversation-search.db')
  }

  private loadWorkspaceFolderMap(): Map<string, string> {
    if (this.workspaceMapCache && Date.now() - this.workspaceMapCache.loadedAt < 15_000) {
      return this.workspaceMapCache.map
    }
    const map = new Map<string, string>()
    const wsRoot = join(this.cursorUserDir, 'workspaceStorage')
    if (existsSync(wsRoot)) {
      try {
        for (const entry of readdirSync(wsRoot)) {
          const wsJson = join(wsRoot, entry, 'workspace.json')
          if (!existsSync(wsJson)) continue
          try {
            const parsed = JSON.parse(readFileSync(wsJson, 'utf8')) as { folder?: string }
            const decoded = parsed.folder ? decodeCursorFolderUri(parsed.folder) : null
            if (decoded) map.set(entry, decoded)
          } catch {
            // Skip unreadable workspace metadata.
          }
        }
      } catch {
        // Ignore directory errors.
      }
    }
    this.workspaceMapCache = { loadedAt: Date.now(), map }
    return map
  }

  private findTranscriptJsonl(composerId: string, folderPath: string | null): string | null {
    if (folderPath) {
      const slug = encodeCursorProjectSlug(folderPath)
      const direct = join(
        this.cursorProjectsDir,
        slug,
        'agent-transcripts',
        composerId,
        `${composerId}.jsonl`
      )
      if (existsSync(direct)) return direct
    }
    if (!existsSync(this.cursorProjectsDir)) return null
    try {
      for (const projectSlug of readdirSync(this.cursorProjectsDir)) {
        const candidate = join(
          this.cursorProjectsDir,
          projectSlug,
          'agent-transcripts',
          composerId,
          `${composerId}.jsonl`
        )
        if (existsSync(candidate)) return candidate
      }
    } catch {
      // Ignore scan errors.
    }
    return null
  }

  async probeStatus(): Promise<ExternalProviderProbeResult> {
    const paths = [this.stateDbPath, this.cursorProjectsDir].filter((p) => existsSync(p))
    return {
      available: existsSync(this.stateDbPath) || existsSync(this.cursorProjectsDir),
      paths: paths.length > 0 ? paths : [this.stateDbPath],
      error: null
    }
  }

  async listRawSessions(): Promise<RawExternalSessionRecord[]> {
    const workspaceMap = this.loadWorkspaceFolderMap()
    const rows = withReadonlySqlite(this.stateDbPath, (db) => {
      if (!sqliteTableExists(db, 'composerHeaders')) return []
      const cols = sqliteTableColumns(db, 'composerHeaders')
      const subagentFilter = cols.has('isSubagent') ? 'WHERE COALESCE(isSubagent, 0) = 0' : ''
      return db
        .prepare(
          `SELECT composerId, workspaceId, createdAt, lastUpdatedAt, value FROM composerHeaders ${subagentFilter}`
        )
        .all() as Array<Record<string, unknown>>
    })
    if (!rows) return []

    const results: RawExternalSessionRecord[] = []
    for (const row of rows) {
      const sessionId = String(row['composerId'] ?? '').trim()
      if (!sessionId) continue
      const workspaceId = typeof row['workspaceId'] === 'string' ? row['workspaceId'] : ''
      const folderPath = workspaceId ? (workspaceMap.get(workspaceId) ?? null) : null
      let parsedName = ''
      let subtitle = ''
      if (typeof row['value'] === 'string' && row['value'].trim()) {
        try {
          const head = JSON.parse(row['value']) as Record<string, unknown>
          if (typeof head['name'] === 'string') parsedName = head['name']
          if (typeof head['subtitle'] === 'string') subtitle = head['subtitle']
        } catch {
          // Ignore malformed header JSON.
        }
      }
      const updatedAt = Number(row['lastUpdatedAt'] ?? row['createdAt'] ?? 0)
      const createdAt = Number(row['createdAt'] ?? updatedAt)
      if (!parsedName && !subtitle && !this.findTranscriptJsonl(sessionId, folderPath)) continue

      results.push({
        source: 'cursor',
        group: 'cursor',
        sessionId,
        title: deriveSessionTitle(parsedName, subtitle, updatedAt),
        preview: sanitizeSessionText(subtitle).text.slice(0, 180),
        candidatePaths: folderPath ? [folderPath] : [],
        updatedAt,
        createdAt,
        turnCount: 1,
        hasArtifacts: false,
        transcriptPath: null
      })
    }
    return results
  }

  async searchSessionIdsByText(query: string, limit = 25): Promise<Set<string>> {
    const matched = new Set<string>()
    const trimmed = query.trim().replace(/["'*]/g, ' ')
    if (!trimmed) return matched
    const rows = withReadonlySqlite(this.searchDbPath, (db) => {
      if (!sqliteTableExists(db, 'conversation_fts') || !sqliteTableExists(db, 'conversations')) {
        return []
      }
      return db
        .prepare(
          `SELECT c.id FROM conversation_fts f
           JOIN conversations c ON c.fts_rowid = f.rowid
           WHERE conversation_fts MATCH ? LIMIT ?`
        )
        .all(`"${trimmed}"`, limit) as Array<{ id?: string }>
    })
    for (const row of rows ?? []) {
      if (row.id) matched.add(`cursor:${row.id}`)
    }
    return matched
  }

  async readTranscript(
    _source: ExternalSessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null> {
    const workspaceMap = this.loadWorkspaceFolderMap()
    const header = withReadonlySqlite(this.stateDbPath, (db) => {
      if (!sqliteTableExists(db, 'composerHeaders')) return null
      return db
        .prepare(
          'SELECT workspaceId, createdAt, lastUpdatedAt, value FROM composerHeaders WHERE composerId = ?'
        )
        .get(sessionId) as Record<string, unknown> | undefined
    })

    const workspaceId = typeof header?.['workspaceId'] === 'string' ? header['workspaceId'] : ''
    const folderPath = workspaceId ? (workspaceMap.get(workspaceId) ?? null) : null
    const jsonlPath = this.findTranscriptJsonl(sessionId, folderPath)
    const turns = jsonlPath
      ? extractCursorJsonlTurns(
          await readJsonlRecords(jsonlPath),
          options?.includeToolOutput ?? false
        )
      : readCursorDiskKvTurns(this.stateDbPath, sessionId)

    if (turns.length === 0 && !header) return null
    const page = paginateTurns(turns, options)
    let explicitTitle = ''
    if (typeof header?.['value'] === 'string') {
      try {
        const parsed = JSON.parse(header['value']) as Record<string, unknown>
        if (typeof parsed['name'] === 'string') explicitTitle = parsed['name']
      } catch {
        // Ignore parse failure.
      }
    }
    const updatedAt = Number(header?.['lastUpdatedAt'] ?? header?.['createdAt'] ?? Date.now())
    const createdAt = Number(header?.['createdAt'] ?? updatedAt)
    const revision =
      (jsonlPath ? await getFileRevision(jsonlPath) : null) ??
      (await getFileRevision(this.stateDbPath)) ??
      `${updatedAt}:${turns.length}`
    const firstUser = turns.find((t) => t.role === 'user')?.content ?? ''

    return {
      summary: {
        source: 'cursor',
        group: 'cursor',
        sessionId,
        sessionKey: formatSessionRefKey({ source: 'cursor', sessionId }),
        title: deriveSessionTitle(explicitTitle, firstUser, updatedAt),
        preview: turns.at(-1)?.content.slice(0, 180) ?? '',
        cwd: folderPath,
        projectId: null,
        updatedAt,
        createdAt,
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
    const workspaceMap = this.loadWorkspaceFolderMap()
    const header = withReadonlySqlite(this.stateDbPath, (db) => {
      if (!sqliteTableExists(db, 'composerHeaders')) return null
      return db
        .prepare('SELECT workspaceId FROM composerHeaders WHERE composerId = ?')
        .get(sessionId) as { workspaceId?: string } | undefined
    })
    const folderPath = header?.workspaceId ? (workspaceMap.get(header.workspaceId) ?? null) : null
    return (
      this.findTranscriptJsonl(sessionId, folderPath) ??
      (existsSync(this.stateDbPath) ? this.stateDbPath : null)
    )
  }
}
