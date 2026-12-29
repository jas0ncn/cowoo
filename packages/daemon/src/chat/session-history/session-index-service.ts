import type { DatabaseSync } from 'node:sqlite'
import {
  externalSourceToGroup,
  formatSessionRefKey,
  sessionSourceToGroup,
  type ExternalSessionGroupKey,
  type ExternalSessionsListResponse,
  type ExternalSessionSourceKind,
  type ExternalSessionSourceStatus,
  type ProjectExternalSessionsResponse,
  type SessionMentionsResponse,
  type SessionSourceKind,
  type SessionSummary,
  type SessionTranscriptPage
} from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import type { ExternalSessionSettingsStore } from '../../settings/external-session-settings-store.js'
import { CowooInternalSessionProvider } from './cowoo-internal-session-provider.js'
import { CowooOriginFilter } from './cowoo-origin-filter.js'
import { createExternalSessionWorkers } from './external-session-workers.js'
import { readFilePrefixUtf8 } from './safe-jsonl-reader.js'
import { groupExternalSessions, rankSessionMentions } from './session-mention-ranker.js'
import { SessionProjectMatcher } from './session-project-matcher.js'
import { scanExternalSessionProvider } from './session-provider-scan.js'
import {
  withTimeout,
  type ExternalSessionProvider,
  type RawExternalSessionRecord,
  type ReadTranscriptOptions,
  type SessionSearchHit,
  type UnifiedSessionReader
} from './session-provider-contract.js'

const PROVIDER_CACHE_TTL_MS = 10_000
const PROVIDER_QUERY_TIMEOUT_MS = 300

interface IndexedSessionSummary {
  readonly summary: SessionSummary
  readonly matchedProjectIds: readonly string[]
}

interface ProviderCacheEntry {
  readonly fetchedAt: number
  readonly records: RawExternalSessionRecord[]
  readonly error: string | null
}

export interface SessionIndexServiceDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly settingsStore: ExternalSessionSettingsStore
  readonly externalProviders?: readonly ExternalSessionProvider[]
  readonly providerTimeoutMs?: number
  readonly log?: DaemonLogWriter
}

export class SessionIndexService implements UnifiedSessionReader {
  private readonly internalProvider: CowooInternalSessionProvider
  readonly externalProviders: readonly ExternalSessionProvider[]
  private readonly externalWorkers: ReturnType<typeof createExternalSessionWorkers> | undefined
  private readonly originFilter: CowooOriginFilter
  private readonly cache = new Map<ExternalSessionGroupKey, ProviderCacheEntry>()
  private readonly inflight = new Map<ExternalSessionGroupKey, Promise<ProviderCacheEntry>>()
  private readonly timeoutMs: number

  constructor(private readonly deps: SessionIndexServiceDeps) {
    this.internalProvider = new CowooInternalSessionProvider(deps.db)
    this.originFilter = new CowooOriginFilter(deps.db, deps.paths)
    this.timeoutMs = deps.providerTimeoutMs ?? PROVIDER_QUERY_TIMEOUT_MS
    this.externalWorkers = deps.externalProviders ? undefined : createExternalSessionWorkers()
    this.externalProviders = deps.externalProviders ?? this.externalWorkers!.providers
  }

  async close(): Promise<void> {
    await this.externalWorkers?.close()
  }

  recordOwnedNativeSession(nativeSessionId: string): void {
    this.originFilter.recordOwnedNativeSession(nativeSessionId)
  }

  private getProviderForSource(
    source: ExternalSessionSourceKind
  ): ExternalSessionProvider | undefined {
    const group = externalSourceToGroup(source)
    return this.externalProviders.find((p) => p.group === group)
  }

  private refreshProvider(provider: ExternalSessionProvider): Promise<ProviderCacheEntry> {
    const existing = this.inflight.get(provider.group)
    if (existing) return existing

    const promise = (async (): Promise<ProviderCacheEntry> => {
      try {
        const records = await scanExternalSessionProvider(provider, this.timeoutMs, this.deps.log)
        const entry: ProviderCacheEntry = { fetchedAt: Date.now(), records, error: null }
        this.cache.set(provider.group, entry)
        return entry
      } catch (error) {
        const prev = this.cache.get(provider.group)
        const entry: ProviderCacheEntry = {
          fetchedAt: Date.now(),
          records: prev?.records ?? [],
          error: error instanceof Error ? error.message : String(error)
        }
        this.cache.set(provider.group, entry)
        return entry
      } finally {
        this.inflight.delete(provider.group)
      }
    })()

    this.inflight.set(provider.group, promise)
    return promise
  }

  private async getProviderRecords(
    provider: ExternalSessionProvider,
    forceRefresh = false
  ): Promise<ProviderCacheEntry> {
    const cached = this.cache.get(provider.group)
    if (!forceRefresh && cached) {
      if (Date.now() - cached.fetchedAt > PROVIDER_CACHE_TTL_MS) {
        void this.refreshProvider(provider)
      }
      return cached
    }
    const fresh = await withTimeout(this.refreshProvider(provider), this.timeoutMs)
    return fresh ?? cached ?? { fetchedAt: 0, records: [], error: null }
  }

  private async loadFilteredExternalSummaries(
    forceRefresh = false
  ): Promise<IndexedSessionSummary[]> {
    const matcher = await SessionProjectMatcher.create(this.deps.repository.listProjects())
    const enabledProviders = this.externalProviders.filter((p) =>
      this.deps.settingsStore.isGroupEnabled(p.group)
    )
    const entries = await Promise.all(
      enabledProviders.map((provider) => this.getProviderRecords(provider, forceRefresh))
    )

    const summaries: IndexedSessionSummary[] = []
    for (const entry of entries) {
      for (const raw of entry.records) {
        if (
          await this.originFilter.isExcludedByMetadata({
            nativeSessionId: raw.sessionId,
            paths: raw.candidatePaths,
            originator: raw.originator
          })
        ) {
          continue
        }
        const path = raw.transcriptPath
        if (
          path &&
          (await this.originFilter.hasCowooPromptFingerprint(
            JSON.stringify([raw.source, raw.sessionId, raw.updatedAt, path]),
            () => readFilePrefixUtf8(path, 4096)
          ))
        )
          continue
        const { projectId, projectIds, matchedCwd } = await matcher.matchProject(raw.candidatePaths)
        summaries.push({
          matchedProjectIds: projectIds,
          summary: {
            source: raw.source,
            group: raw.group,
            sessionId: raw.sessionId,
            sessionKey: formatSessionRefKey({ source: raw.source, sessionId: raw.sessionId }),
            title: raw.title,
            preview: raw.preview,
            cwd: matchedCwd,
            projectId,
            updatedAt: raw.updatedAt,
            createdAt: raw.createdAt,
            turnCount: raw.turnCount,
            hasArtifacts: raw.hasArtifacts,
            available: true,
            archived: false
          }
        })
      }
    }
    return summaries.toSorted((a, b) => b.summary.updatedAt - a.summary.updatedAt)
  }

  async listExternalSessions(
    options: {
      readonly group?: ExternalSessionGroupKey
      readonly query?: string
      readonly limit?: number
      readonly offset?: number
      readonly refresh?: boolean
    } = {}
  ): Promise<ExternalSessionsListResponse> {
    const all = await this.loadFilteredExternalSummaries(Boolean(options.refresh))
    return groupExternalSessions(
      all.map((entry) => entry.summary),
      options
    )
  }

  async listProjectExternalSessions(
    projectId: string,
    options: {
      readonly group?: ExternalSessionGroupKey
      readonly limit?: number
      readonly offset?: number
      readonly refresh?: boolean
    } = {}
  ): Promise<ProjectExternalSessionsResponse> {
    const all = await this.loadFilteredExternalSummaries(Boolean(options.refresh))
    const projectSessions = all
      .filter((entry) => entry.matchedProjectIds.includes(projectId))
      .map((entry) => ({ ...entry.summary, projectId }))
    return { projectId, ...groupExternalSessions(projectSessions, options) }
  }

  private listReferencedSessionOrder(threadId: string | null | undefined): Map<string, number> {
    const map = new Map<string, number>()
    if (!threadId) return map
    try {
      const rows = this.deps.db
        .prepare(
          `SELECT session_key, last_referenced_at FROM thread_referenced_sessions
           WHERE thread_id = ? ORDER BY last_referenced_at DESC`
        )
        .all(threadId) as Array<{ session_key: string; last_referenced_at: number }>
      for (const row of rows) map.set(row.session_key, row.last_referenced_at)
    } catch {
      // Ignore if table unavailable.
    }
    return map
  }

  async searchSessionMentions(
    projectId: string | null,
    options: { readonly query?: string; readonly threadId?: string | null } = {}
  ): Promise<SessionMentionsResponse> {
    const rawQuery = (options.query ?? '').trim().toLowerCase()
    const activeThreadId = options.threadId ?? null
    const selfKey = activeThreadId
      ? formatSessionRefKey({ source: 'cowoo', sessionId: activeThreadId })
      : null

    const [externalAll, internalAll] = await Promise.all([
      this.loadFilteredExternalSummaries(false),
      Promise.resolve(this.internalProvider.listSummaries())
    ])
    const externalMapped = externalAll.map((entry) =>
      projectId && entry.matchedProjectIds.includes(projectId)
        ? { ...entry.summary, projectId }
        : entry.summary
    )
    const combined = [...internalAll, ...externalMapped].filter(
      (item) => item.sessionKey !== selfKey
    )
    const ftsMatches = new Set<string>()
    if (rawQuery) {
      const tasks = this.externalProviders
        .filter((p) => this.deps.settingsStore.isGroupEnabled(p.group) && p.searchSessionIdsByText)
        .map((p) => withTimeout(p.searchSessionIdsByText!(rawQuery, 20), this.timeoutMs))
      for (const set of await Promise.all(tasks)) {
        if (set) for (const key of set) ftsMatches.add(key)
      }
    }

    return rankSessionMentions({
      combined,
      projectId,
      projects: this.deps.repository.listProjects(),
      rawQuery,
      referencedMap: this.listReferencedSessionOrder(activeThreadId),
      ftsMatches
    })
  }

  async readTranscript(
    source: SessionSourceKind,
    sessionId: string,
    options?: ReadTranscriptOptions
  ): Promise<SessionTranscriptPage | null> {
    if (source === 'cowoo') return this.internalProvider.readTranscript(sessionId, options)
    if (!this.deps.settingsStore.isGroupEnabled(externalSourceToGroup(source))) return null
    if (this.originFilter.isOwnedNativeSessionId(sessionId)) return null
    const provider = this.getProviderForSource(source)
    if (!provider) return null
    const page = await provider.readTranscript(source, sessionId, options)
    if (!page) return null
    if (
      await this.originFilter.isExcludedByMetadata({
        nativeSessionId: sessionId,
        paths: page.summary.cwd ? [page.summary.cwd] : []
      })
    ) {
      return null
    }
    const matcher = await SessionProjectMatcher.create(this.deps.repository.listProjects())
    const { projectId, matchedCwd } = await matcher.matchProject(
      page.summary.cwd ? [page.summary.cwd] : []
    )
    return {
      ...page,
      summary: { ...page.summary, projectId, cwd: matchedCwd ?? page.summary.cwd }
    }
  }

  async searchTranscript(
    source: SessionSourceKind,
    sessionId: string,
    query: string,
    limit = 10
  ): Promise<SessionSearchHit[]> {
    if (source === 'cowoo') return this.internalProvider.searchTranscript(sessionId, query, limit)
    if (!this.deps.settingsStore.isGroupEnabled(externalSourceToGroup(source))) return []
    if (this.originFilter.isOwnedNativeSessionId(sessionId)) return []
    const provider = this.getProviderForSource(source)
    return provider ? provider.searchTranscript(source, sessionId, query, limit) : []
  }

  async resolveWatchTarget(
    source: ExternalSessionSourceKind,
    sessionId: string
  ): Promise<string | null> {
    const provider = this.getProviderForSource(source)
    return provider ? provider.resolveWatchTarget(source, sessionId) : null
  }

  async getSourceStatuses(): Promise<ExternalSessionSourceStatus[]> {
    const allFiltered = await this.loadFilteredExternalSummaries(true)
    const statuses: ExternalSessionSourceStatus[] = []
    for (const provider of this.externalProviders) {
      const probe = await provider.probeStatus()
      const cacheEntry = this.cache.get(provider.group)
      statuses.push({
        group: provider.group,
        enabled: this.deps.settingsStore.isGroupEnabled(provider.group),
        available: probe.available,
        paths: [...probe.paths],
        sessionCount: allFiltered.filter((s) => s.summary.group === provider.group).length,
        error: cacheEntry?.error ?? probe.error
      })
    }
    return statuses
  }

  async isSessionAccessibleForProjectSearch(
    projectId: string,
    source: SessionSourceKind,
    sessionId: string
  ): Promise<boolean> {
    if (source === 'cowoo') {
      return this.deps.repository.getThreadById(sessionId)?.projectId === projectId
    }
    const group = sessionSourceToGroup(source)
    if (group !== 'cowoo' && !this.deps.settingsStore.isGroupEnabled(group)) return false
    const page = await this.readTranscript(source, sessionId, { limit: 1 })
    if (!page) return false
    const matcher = await SessionProjectMatcher.create(this.deps.repository.listProjects())
    return (
      await matcher.matchProject(page.summary.cwd ? [page.summary.cwd] : [])
    ).projectIds.includes(projectId)
  }
}
