import type { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import {
  externalSourceToGroup,
  formatSessionRefKey,
  sessionSourceToGroup,
  type ExternalSessionGroupKey,
  type ExternalSessionGroupSessionsResponse,
  type ExternalSessionsGroupedResponse,
  type ExternalSessionsListResponse,
  type ExternalSessionSourceKind,
  type ExternalSessionSourceStatus,
  type Project,
  type ProjectExternalSessionsResponse,
  type SessionMentionsResponse,
  type SessionSourceKind,
  type SessionTranscriptPage
} from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { AntigravitySessionProvider } from './antigravity-session-provider.js'
import { ClaudeSessionProvider } from './claude-session-provider.js'
import { CodexSessionProvider } from './codex-session-provider.js'
import { CowooInternalSessionProvider } from './cowoo-internal-session-provider.js'
import { CowooOriginFilter } from './cowoo-origin-filter.js'
import { CursorSessionProvider } from './cursor-session-provider.js'
import {
  attachProjectGroupBadges,
  buildGroupedExternalSessions,
  listSessionsForGroup,
  type GroupableExternalSession
} from './external-session-grouper.js'
import { orderProjectsByIds, projectsSignature } from './external-session-index-helpers.js'
import { ExternalSessionProviderIndex } from './external-session-provider-index.js'
import { groupExternalSessions, rankSessionMentions } from './session-mention-ranker.js'
import { SessionProjectMatcher } from './session-project-matcher.js'
import {
  withTimeout,
  type ExternalSessionProvider,
  type ReadTranscriptOptions,
  type SessionSearchHit,
  type UnifiedSessionReader
} from './session-provider-contract.js'

const PROVIDER_QUERY_TIMEOUT_MS = 300

interface AttributionSnapshot {
  readonly cacheKey: string
  readonly sessions: GroupableExternalSession[]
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
  private readonly externalProviders: readonly ExternalSessionProvider[]
  private readonly originFilter: CowooOriginFilter
  private readonly providerIndex: ExternalSessionProviderIndex
  private readonly timeoutMs: number
  private attributedCache: AttributionSnapshot | null = null

  constructor(private readonly deps: SessionIndexServiceDeps) {
    this.internalProvider = new CowooInternalSessionProvider(deps.db)
    this.originFilter = new CowooOriginFilter(deps.db, deps.paths)
    this.timeoutMs = deps.providerTimeoutMs ?? PROVIDER_QUERY_TIMEOUT_MS
    this.externalProviders = deps.externalProviders ?? [
      new CodexSessionProvider(),
      new CursorSessionProvider(),
      new AntigravitySessionProvider(),
      new ClaudeSessionProvider()
    ]
    this.providerIndex = new ExternalSessionProviderIndex(
      this.externalProviders,
      deps.settingsStore,
      this.originFilter,
      this.timeoutMs,
      deps.log
    )
  }

  recordOwnedNativeSession(nativeSessionId: string): void {
    this.originFilter.recordOwnedNativeSession(nativeSessionId)
  }

  private getProviderForSource(
    source: ExternalSessionSourceKind
  ): ExternalSessionProvider | undefined {
    return this.externalProviders.find((p) => p.group === externalSourceToGroup(source))
  }

  private activeProjects(projectOrder?: string | null): Project[] {
    return orderProjectsByIds(this.deps.repository.listProjects(false), projectOrder)
  }

  private projectById(projects: readonly Project[]): Map<string, Project> {
    return new Map(projects.map((p) => [p.id, p]))
  }

  private async getGroupableSessions(
    forceRefresh: boolean,
    projectOrder?: string | null
  ): Promise<{
    sessions: GroupableExternalSession[]
    matcher: SessionProjectMatcher
    projectById: Map<string, Project>
    homeDir: string
  }> {
    const projects = this.activeProjects(projectOrder)
    const indexed = await this.providerIndex.loadFiltered(projects, forceRefresh)
    const cacheKey = [
      this.providerIndex.providerTimestampsSig(),
      this.providerIndex.enabledGroupsSig(),
      projectsSignature(projects),
      projectOrder ?? ''
    ].join('||')
    if (!forceRefresh && this.attributedCache?.cacheKey === cacheKey) {
      return {
        sessions: this.attributedCache.sessions,
        matcher: new SessionProjectMatcher(projects),
        projectById: this.projectById(projects),
        homeDir: homedir()
      }
    }
    const sessions = this.providerIndex.toGroupable(indexed)
    this.attributedCache = { cacheKey, sessions }
    return {
      sessions,
      matcher: new SessionProjectMatcher(projects),
      projectById: this.projectById(projects),
      homeDir: homedir()
    }
  }

  async listExternalSessions(
    options: {
      readonly group?: ExternalSessionGroupKey
      readonly query?: string
      readonly limit?: number
      readonly offset?: number
      readonly refresh?: boolean
      readonly projectOrder?: string
    } = {}
  ): Promise<ExternalSessionsListResponse> {
    const { sessions, matcher, projectById, homeDir } = await this.getGroupableSessions(
      Boolean(options.refresh),
      options.projectOrder
    )
    return groupExternalSessions(
      attachProjectGroupBadges(sessions, matcher, projectById, homeDir),
      options
    )
  }

  async listGroupedExternalSessions(
    options: {
      readonly group?: ExternalSessionGroupKey
      readonly query?: string
      readonly groupLimit?: number
      readonly groupOffset?: number
      readonly sessionsPerGroup?: number
      readonly expandGroupId?: readonly string[]
      readonly activeSessionKey?: string
      readonly projectOrder?: string
      readonly refresh?: boolean
    } = {}
  ): Promise<ExternalSessionsGroupedResponse> {
    const { sessions, matcher, projectById, homeDir } = await this.getGroupableSessions(
      Boolean(options.refresh),
      options.projectOrder
    )
    return buildGroupedExternalSessions(sessions, matcher, projectById, homeDir, options)
  }

  async listExternalGroupSessions(options: {
    readonly groupId: string
    readonly group?: ExternalSessionGroupKey
    readonly query?: string
    readonly limit?: number
    readonly offset?: number
    readonly projectOrder?: string
    readonly refresh?: boolean
  }): Promise<ExternalSessionGroupSessionsResponse> {
    const { sessions, matcher, projectById, homeDir } = await this.getGroupableSessions(
      Boolean(options.refresh),
      options.projectOrder
    )
    return listSessionsForGroup(sessions, matcher, projectById, homeDir, options)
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
    const all = await this.providerIndex.loadFiltered(
      this.activeProjects(),
      Boolean(options.refresh)
    )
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
    projectId: string,
    options: { readonly query?: string; readonly threadId?: string | null } = {}
  ): Promise<SessionMentionsResponse> {
    const rawQuery = (options.query ?? '').trim().toLowerCase()
    const activeThreadId = options.threadId ?? null
    const selfKey = activeThreadId
      ? formatSessionRefKey({ source: 'cowoo', sessionId: activeThreadId })
      : null
    const [externalAll, internalAll] = await Promise.all([
      this.providerIndex.loadFiltered(this.activeProjects(), false),
      Promise.resolve(this.internalProvider.listSummaries())
    ])
    const externalMapped = externalAll.map((entry) =>
      entry.matchedProjectIds.includes(projectId) ? { ...entry.summary, projectId } : entry.summary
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
      this.originFilter.isExcludedByMetadata({
        nativeSessionId: sessionId,
        paths: page.summary.cwd ? [page.summary.cwd] : []
      })
    ) {
      return null
    }
    const matcher = new SessionProjectMatcher(this.activeProjects())
    const { projectId, matchedCwd } = matcher.matchProject(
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
    const allFiltered = await this.providerIndex.loadFiltered(this.activeProjects(), true)
    return Promise.all(
      this.externalProviders.map(async (provider) => {
        const probe = await provider.probeStatus()
        const cacheEntry = this.providerIndex.getCacheEntry(provider.group)
        return {
          group: provider.group,
          enabled: this.deps.settingsStore.isGroupEnabled(provider.group),
          available: probe.available,
          paths: [...probe.paths],
          sessionCount: allFiltered.filter((s) => s.summary.group === provider.group).length,
          error: cacheEntry?.error ?? probe.error
        }
      })
    )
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
    return new SessionProjectMatcher(this.activeProjects())
      .matchProject(page.summary.cwd ? [page.summary.cwd] : [])
      .projectIds.includes(projectId)
  }
}
