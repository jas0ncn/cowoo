import { runGitReadOnly } from '../workspace/git-command-runner.js'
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
  private readonly removedRepoNames = new Map<string, Set<string>>()
  private readonly observedBranches = new Map<string, string | null>()
  private branchTimer: ReturnType<typeof setInterval> | undefined
  private branchScan: Promise<void> | undefined
  private stopped = false

  constructor(private readonly deps: DomainMapFreshnessMonitorDeps) {
    this.now = deps.now ?? Date.now
  }

  getCached(projectId: string): ProjectDomainMapFreshness | null {
    return this.latestFreshness.get(projectId) ?? null
  }

  observeProject(projectId: string): void {
    if (this.stopped || this.observedBranches.has(projectId)) return
    this.observedBranches.set(projectId, null)
    if (!this.branchTimer) {
      this.branchTimer = setInterval(() => this.checkObservedBranches(), 15_000)
      this.branchTimer.unref()
    }
    this.checkObservedBranches()
  }

  private checkObservedBranches(): void {
    if (this.branchScan || this.stopped) return
    this.branchScan = this.scanObservedBranches().finally(() => {
      this.branchScan = undefined
    })
  }

  private async scanObservedBranches(): Promise<void> {
    for (const [projectId, previous] of this.observedBranches) {
      if (this.stopped) return
      const project = this.deps.repository.getProjectById(projectId)
      if (!project) {
        this.observedBranches.delete(projectId)
        continue
      }
      try {
        if (!(await this.deps.domainMapStore.read(projectId)).trim()) continue
        const branches = await Promise.all(
          project.repos.map(async ({ name, path }) => {
            const ref = await runGitReadOnly(path, ['symbolic-ref', '--quiet', 'HEAD'])
            const detachedHead =
              ref ?? (await runGitReadOnly(path, ['rev-parse', '--verify', 'HEAD']))
            return [name, path, detachedHead?.trim() ?? null]
          })
        )
        const fingerprint = JSON.stringify(branches)
        if (previous !== fingerprint && !this.stopped) {
          await this.checkProject(projectId)
          this.observedBranches.set(projectId, fingerprint)
        }
      } catch {
        // A transient Git or filesystem error is retried on the next scan.
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true
    clearInterval(this.branchTimer)
    await Promise.allSettled([this.branchScan, ...this.inFlightByProject.values()])
  }

  scheduleCheck(projectId: string, options?: CheckDomainMapFreshnessOptions): void {
    if (this.stopped) return
    this.observeProject(projectId)
    void this.checkProject(projectId, options).catch(() => undefined)
  }

  checkProject(
    projectId: string,
    options?: CheckDomainMapFreshnessOptions
  ): Promise<ProjectDomainMapFreshness> {
    const prev = this.inFlightByProject.get(projectId) ?? Promise.resolve(undefined)
    const next = prev.catch(() => undefined).then(() => this.runCheck(projectId, options))
    this.inFlightByProject.set(projectId, next)
    const clear = () => {
      if (this.inFlightByProject.get(projectId) === next) {
        this.inFlightByProject.delete(projectId)
      }
    }
    void next.then(clear, clear)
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

    const names = new Set(project.repos.map((repo) => repo.name))
    const removed = this.removedRepoNames.get(projectId) ?? new Set<string>()
    for (const previous of options?.previousRepoNames ?? []) {
      if (!names.has(previous)) removed.add(previous)
    }
    for (const name of names) removed.delete(name)
    if (removed.size > 0) this.removedRepoNames.set(projectId, removed)
    else this.removedRepoNames.delete(projectId)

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
          { ...options, previousRepoNames: [...removed], now: options?.now ?? this.now }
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
