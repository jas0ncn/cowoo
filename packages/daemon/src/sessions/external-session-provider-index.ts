import {
  formatSessionRefKey,
  type ExternalSessionGroupKey,
  type SessionSummary
} from '@cowoo/shared'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import type { CowooOriginFilter } from './cowoo-origin-filter.js'
import type { GroupableExternalSession } from './external-session-grouper.js'
import { readFilePrefixUtf8 } from './safe-jsonl-reader.js'
import { SessionProjectMatcher } from './session-project-matcher.js'
import { scanExternalSessionProvider } from './session-provider-scan.js'
import {
  withTimeout,
  type ExternalSessionProvider,
  type RawExternalSessionRecord
} from './session-provider-contract.js'
import type { Project } from '@cowoo/shared'

const PROVIDER_CACHE_TTL_MS = 10_000

export interface IndexedSessionSummary {
  readonly summary: SessionSummary
  readonly matchedProjectIds: readonly string[]
  readonly candidatePaths: readonly string[]
}

interface ProviderCacheEntry {
  readonly fetchedAt: number
  readonly records: RawExternalSessionRecord[]
  readonly error: string | null
}

/**
 * Provider cache + anti-echo filtered external session loader shared by SessionIndexService.
 */
export class ExternalSessionProviderIndex {
  private readonly cache = new Map<ExternalSessionGroupKey, ProviderCacheEntry>()
  private readonly inflight = new Map<ExternalSessionGroupKey, Promise<ProviderCacheEntry>>()

  constructor(
    private readonly externalProviders: readonly ExternalSessionProvider[],
    private readonly settingsStore: ExternalSessionSettingsStore,
    private readonly originFilter: CowooOriginFilter,
    private readonly timeoutMs: number,
    private readonly log?: DaemonLogWriter
  ) {}

  getCacheEntry(group: ExternalSessionGroupKey): ProviderCacheEntry | undefined {
    return this.cache.get(group)
  }

  providerTimestampsSig(): string {
    return this.externalProviders
      .map((p) => `${p.group}:${this.cache.get(p.group)?.fetchedAt ?? 0}`)
      .join(',')
  }

  enabledGroupsSig(): string {
    return this.externalProviders
      .map((p) => `${p.group}:${this.settingsStore.isGroupEnabled(p.group) ? 1 : 0}`)
      .join(',')
  }

  private refreshProvider(provider: ExternalSessionProvider): Promise<ProviderCacheEntry> {
    const existing = this.inflight.get(provider.group)
    if (existing) return existing
    const promise = (async (): Promise<ProviderCacheEntry> => {
      try {
        const records = await scanExternalSessionProvider(provider, this.timeoutMs, this.log)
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
      if (Date.now() - cached.fetchedAt > PROVIDER_CACHE_TTL_MS) void this.refreshProvider(provider)
      return cached
    }
    return (
      (await withTimeout(this.refreshProvider(provider), this.timeoutMs)) ??
      cached ?? { fetchedAt: 0, records: [], error: null }
    )
  }

  async loadFiltered(
    projects: readonly Project[],
    forceRefresh = false
  ): Promise<IndexedSessionSummary[]> {
    const matcher = new SessionProjectMatcher(projects)
    const enabledProviders = this.externalProviders.filter((p) =>
      this.settingsStore.isGroupEnabled(p.group)
    )
    const entries = await Promise.all(
      enabledProviders.map((provider) => this.getProviderRecords(provider, forceRefresh))
    )
    const summaries: IndexedSessionSummary[] = []
    for (const entry of entries) {
      for (const raw of entry.records) {
        if (
          this.originFilter.isExcludedByMetadata({
            nativeSessionId: raw.sessionId,
            paths: raw.candidatePaths,
            originator: raw.originator
          })
        ) {
          continue
        }
        if (raw.transcriptPath) {
          const sample = await readFilePrefixUtf8(raw.transcriptPath, 4096)
          if (
            sample &&
            this.originFilter.hasCowooPromptFingerprint(
              `${raw.source}:${raw.sessionId}:${raw.updatedAt}`,
              sample
            )
          ) {
            continue
          }
        }
        const paths = raw.candidatePaths.filter((p): p is string => Boolean(p))
        const { projectId, projectIds, matchedCwd } = matcher.matchProject(paths)
        summaries.push({
          matchedProjectIds: projectIds,
          candidatePaths: paths,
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
            available: true
          }
        })
      }
    }
    return summaries.toSorted((a, b) => b.summary.updatedAt - a.summary.updatedAt)
  }

  toGroupable(indexed: readonly IndexedSessionSummary[]): GroupableExternalSession[] {
    return indexed.map((entry) => ({
      summary: entry.summary,
      candidatePaths: entry.candidatePaths,
      matchedProjectIds: entry.matchedProjectIds
    }))
  }
}
