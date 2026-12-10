import type { DaemonWsEvent, ProjectDomainMapFreshness } from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import type { AgentGrowthStore } from './agent-growth-store.js'
import {
  checkDomainMapFreshness,
  type CheckDomainMapFreshnessOptions
} from './domain-map-freshness.js'
import type { ProjectDomainMapStore } from './project-domain-map-store.js'

export interface DomainMapFreshnessMonitorDeps {
  readonly repository: Pick<ProjectRepository, 'getProjectById' | 'listProjectAgents'>
  readonly domainMapStore: ProjectDomainMapStore
  readonly growthStore: AgentGrowthStore
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly now?: () => number
}

function buildFreshnessFingerprint(freshness: ProjectDomainMapFreshness): string {
  if (freshness.missingPaths.length > 0) {
    return [...freshness.missingPaths].toSorted().join('|')
  }
  return 'removed_repo'
}

export class DomainMapFreshnessMonitor {
  private readonly latestFreshness = new Map<string, ProjectDomainMapFreshness>()
  private readonly lastStaleFingerprints = new Map<string, string>()
  private readonly inFlightByProject = new Map<string, Promise<ProjectDomainMapFreshness>>()
  private readonly now: () => number

  constructor(private readonly deps: DomainMapFreshnessMonitorDeps) {
    this.now = deps.now ?? Date.now
  }

  getCached(projectId: string): ProjectDomainMapFreshness | null {
    return this.latestFreshness.get(projectId) ?? null
  }

  scheduleCheck(projectId: string, options?: CheckDomainMapFreshnessOptions): void {
    void this.checkProject(projectId, options).catch(() => undefined)
  }

  checkProject(
    projectId: string,
    options?: CheckDomainMapFreshnessOptions
  ): Promise<ProjectDomainMapFreshness> {
    const prev = this.inFlightByProject.get(projectId) ?? Promise.resolve(undefined)
    const next = prev.catch(() => undefined).then(() => this.runCheck(projectId, options))
    this.inFlightByProject.set(projectId, next)
    void next.finally(() => {
      if (this.inFlightByProject.get(projectId) === next) {
        this.inFlightByProject.delete(projectId)
      }
    })
    return next
  }

  private getKnownStaleFingerprint(projectId: string): string | null {
    const cached = this.lastStaleFingerprints.get(projectId)
    if (cached !== undefined) return cached

    const recent = this.deps.growthStore.listGrowthEvents({
      projectId,
      unreadOnly: true,
      limit: 20
    })
    const staleEvent = recent.events.find(
      (event) => event.kind === 'freshness_stale' && event.revertedAt === null
    )
    const fp = staleEvent?.metadata?.fingerprint
    if (typeof fp === 'string' && fp.length > 0) {
      this.lastStaleFingerprints.set(projectId, fp)
      return fp
    }
    return null
  }

  private async runCheck(
    projectId: string,
    options?: CheckDomainMapFreshnessOptions
  ): Promise<ProjectDomainMapFreshness> {
    const project = this.deps.repository.getProjectById(projectId)
    if (!project) {
      throw new Error(`Project not found: ${projectId}`)
    }

    const content = await this.deps.domainMapStore.read(projectId)
    const freshness: ProjectDomainMapFreshness = !content.trim()
      ? {
          totalPaths: 0,
          missingPaths: [],
          staleRatio: 0,
          checkedAt: Math.trunc((options?.now ?? this.now)()),
          isStale: false
        }
      : await checkDomainMapFreshness(
          content,
          project.repos.map((repo) => ({ name: repo.name, path: repo.path })),
          { ...options, now: options?.now ?? this.now }
        )

    this.latestFreshness.set(projectId, freshness)
    this.deps.broadcast({ kind: 'project_freshness_updated', projectId, freshness })

    if (freshness.isStale) {
      const fingerprint = buildFreshnessFingerprint(freshness)
      if (this.getKnownStaleFingerprint(projectId) !== fingerprint) {
        this.lastStaleFingerprints.set(projectId, fingerprint)
        const agentId =
          project.managerAgentId ??
          this.deps.repository.listProjectAgents(projectId)[0]?.id ??
          'project'
        const summary =
          freshness.missingPaths.length > 0
            ? `${freshness.missingPaths.length} of ${freshness.totalPaths} referenced paths in DOMAIN_MAP.md are missing.`
            : 'A repository referenced in DOMAIN_MAP.md is no longer mounted.'
        const event = this.deps.growthStore.recordGrowthEvent({
          projectId,
          agentId,
          threadId: null,
          kind: 'freshness_stale',
          triggerSource: 'freshness_check',
          title: 'DOMAIN_MAP.md has stale paths',
          summary,
          metadata: {
            totalPaths: freshness.totalPaths,
            missingPaths: freshness.missingPaths,
            staleRatio: freshness.staleRatio,
            fingerprint
          }
        })
        this.deps.broadcast({ kind: 'agent_growth_event_created', event })
      }
    } else {
      this.lastStaleFingerprints.delete(projectId)
    }

    return freshness
  }
}
