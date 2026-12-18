import { realpathSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import type { CowooPaths } from '../../paths/cowoo-paths.js'

const COWOO_FINGERPRINT_PATTERNS: readonly RegExp[] = [
  /You are (?:@[^\n]+|"[^"\n]+"), a teammate in Cowoo project "/,
  /Before working on the task, call Cowoo MCP set_thread_title once\./,
  /Project Roster \(use handoff_to_agent to work with a teammate\):/
]

function normalizeFsPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  let pathStr = trimmed
  if (pathStr.startsWith('file://')) {
    try {
      const url = new URL(pathStr)
      if (url.hostname) return ''
      pathStr = fileURLToPath(url)
    } catch {
      return ''
    }
  }
  const resolved = resolve(pathStr)
  return resolved.endsWith(sep) && resolved.length > 1 ? resolved.slice(0, -1) : resolved
}

function safeRealpath(pathStr: string): string {
  try {
    return realpathSync(pathStr)
  } catch {
    return pathStr
  }
}

/**
 * Four-layer anti-echo filter that excludes Cowoo-spawned native sessions (including historical
 * and deleted threads) from leaking back into the external read-only session list.
 */
export class CowooOriginFilter {
  private readonly cowooRoots: readonly string[]
  private readonly ownedIds = new Set<string>()
  private readonly fingerprintCache = new Map<string, boolean>()

  constructor(
    private readonly db: DatabaseSync,
    paths: CowooPaths
  ) {
    const logicalRoot = normalizeFsPath(paths.rootDir)
    const realRoot = normalizeFsPath(safeRealpath(paths.rootDir))
    this.cowooRoots = logicalRoot === realRoot ? [logicalRoot] : [logicalRoot, realRoot]
    this.reloadOwnedIds()
  }

  reloadOwnedIds(): void {
    this.ownedIds.clear()
    try {
      const ownedRows = this.db
        .prepare('SELECT native_session_id FROM owned_native_sessions')
        .all() as Array<{ native_session_id: string }>
      for (const row of ownedRows) {
        if (row.native_session_id) this.ownedIds.add(row.native_session_id)
      }
      const activeRows = this.db
        .prepare('SELECT native_session_id FROM thread_agent_sessions')
        .all() as Array<{ native_session_id: string }>
      for (const row of activeRows) {
        if (row.native_session_id) this.ownedIds.add(row.native_session_id)
      }
    } catch {
      // Ignore when schema is not yet initialized.
    }
  }

  recordOwnedNativeSession(nativeSessionId: string): void {
    if (nativeSessionId) this.ownedIds.add(nativeSessionId)
  }

  /** Layer 1: Workspace path inside ~/.cowoo/ (logical or resolved realpath). */
  async isCowooWorkspacePath(candidatePath: string | null | undefined): Promise<boolean> {
    if (!candidatePath) return false
    const normalized = normalizeFsPath(candidatePath)
    if (!normalized) return false
    const resolved = await realpath(normalized).catch(() => normalized)
    for (const root of this.cowooRoots) {
      if (
        normalized === root ||
        normalized.startsWith(`${root}${sep}`) ||
        resolved === root ||
        resolved.startsWith(`${root}${sep}`)
      ) {
        return true
      }
    }
    return false
  }

  /** Layer 2: Engine protocol client identifier (e.g. Codex originator === 'cowoo'). */
  isCowooOriginator(originator: string | null | undefined): boolean {
    return typeof originator === 'string' && originator.trim().toLowerCase() === 'cowoo'
  }

  /** Layer 3: Permanent tombstone table + active thread_agent_sessions ID set. */
  isOwnedNativeSessionId(nativeSessionId: string): boolean {
    return this.ownedIds.has(nativeSessionId)
  }

  /** Layer 4: Opening system-context fingerprint detection with revision-keyed cache. */
  async hasCowooPromptFingerprint(
    cacheKey: string,
    readSample: () => Promise<string>
  ): Promise<boolean> {
    const cached = this.fingerprintCache.get(cacheKey)
    if (cached !== undefined) return cached
    const sampleText = await readSample()
    if (!sampleText) return false
    const matched = COWOO_FINGERPRINT_PATTERNS.some((pattern) => pattern.test(sampleText))
    this.fingerprintCache.set(cacheKey, matched)
    if (this.fingerprintCache.size > 4000) {
      const firstKey = this.fingerprintCache.keys().next().value
      if (firstKey) this.fingerprintCache.delete(firstKey)
    }
    return matched
  }

  async isExcludedByMetadata(params: {
    readonly nativeSessionId: string
    readonly paths?: readonly (string | null | undefined)[]
    readonly originator?: string | null
  }): Promise<boolean> {
    if (this.isOwnedNativeSessionId(params.nativeSessionId)) return true
    if (this.isCowooOriginator(params.originator)) return true
    for (const path of params.paths ?? []) {
      if (await this.isCowooWorkspacePath(path)) return true
    }
    return false
  }
}
