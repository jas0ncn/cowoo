import type { DaemonWsEvent, EngineKind } from '@cowoo/shared'
import type { EngineNodeExecutableResolver } from '@cowoo/agent-engine'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { registerGrowthRoutes } from '../server/daemon-growth-routes.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { GrowthSettingsStore } from '../settings/growth-settings-store.js'
import { AgentGrowthStore } from './agent-growth-store.js'
import type { AgentMemoryStore } from './agent-memory-store.js'
import { AgentSkillStore } from './agent-skill-store.js'
import { DistillationCoordinator } from './distillation-coordinator.js'
import { DomainMapFreshnessMonitor } from './domain-map-freshness-monitor.js'
import { ProjectDomainMapStore } from './project-domain-map-store.js'

export interface GrowthServices {
  readonly domainMapStore: ProjectDomainMapStore
  readonly skillStore: AgentSkillStore
  readonly growthSettingsStore: GrowthSettingsStore
  readonly growthStore: AgentGrowthStore
  readonly freshnessMonitor: DomainMapFreshnessMonitor
  readonly distillationCoordinator: DistillationCoordinator
  readonly mcpDeps: {
    readonly growthStore: AgentGrowthStore
    readonly domainMapStore: ProjectDomainMapStore
    readonly skillStore: AgentSkillStore
    readonly onDomainMapUpdated: (projectId: string) => void
  }
  registerProjectHooks(app: Hono): void
  registerRoutes(app: Hono): void
  stop(): Promise<void>
}

export async function createGrowthServices(deps: {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly memoryStore: AgentMemoryStore
  readonly engineSettingsStore: EngineSettingsStore
  readonly engineQuotaService: EngineQuotaService
  readonly acquireEngineUse: (engine: EngineKind) => () => void
  readonly resolveNodeExecutable: EngineNodeExecutableResolver
  readonly hasActiveTurnsInThread: (threadId: string) => boolean
  readonly log?: DaemonLogWriter
  readonly broadcast: (event: DaemonWsEvent) => void
}): Promise<GrowthServices> {
  const domainMapStore = new ProjectDomainMapStore(deps.paths)
  const skillStore = new AgentSkillStore(deps.paths)
  const growthSettingsStore = new GrowthSettingsStore(deps.paths)
  const growthStore = new AgentGrowthStore(deps.db, deps.paths, {
    memoryStore: deps.memoryStore,
    domainMapStore,
    skillStore
  })
  await growthStore.recoverPendingAssetChanges().catch((error: unknown) => {
    deps.log?.({
      event: 'growth_recovery_failed',
      error: error instanceof Error ? error.message : String(error)
    })
  })
  const freshnessMonitor = new DomainMapFreshnessMonitor({
    repository: deps.repository,
    domainMapStore,
    growthStore,
    broadcast: deps.broadcast
  })
  const distillationCoordinator = new DistillationCoordinator({
    db: deps.db,
    paths: deps.paths,
    repository: deps.repository,
    memoryStore: deps.memoryStore,
    domainMapStore,
    skillStore,
    growthStore,
    growthSettingsStore,
    engineSettingsStore: deps.engineSettingsStore,
    engineQuotaService: deps.engineQuotaService,
    acquireEngineUse: deps.acquireEngineUse,
    resolveNodeExecutable: deps.resolveNodeExecutable,
    hasActiveTurnsInThread: deps.hasActiveTurnsInThread,
    onDomainMapUpdated: (projectId) => freshnessMonitor.scheduleCheck(projectId),
    log: deps.log,
    broadcast: deps.broadcast
  })
  distillationCoordinator.start()

  return {
    domainMapStore,
    skillStore,
    growthSettingsStore,
    growthStore,
    freshnessMonitor,
    distillationCoordinator,
    mcpDeps: {
      growthStore,
      domainMapStore,
      skillStore,
      onDomainMapUpdated: (projectId) => freshnessMonitor.scheduleCheck(projectId)
    },
    registerProjectHooks(app) {
      app.use('/api/projects/:projectId', async (c, next) => {
        if (c.req.method !== 'PATCH') return next()
        const projectId = c.req.param('projectId')
        const previous = deps.repository.getProjectById(projectId)
        await next()
        if (c.res.ok && previous) {
          freshnessMonitor.scheduleCheck(projectId, {
            previousRepoNames: previous.repos.map(({ name }) => name)
          })
        }
      })
    },
    registerRoutes(app) {
      registerGrowthRoutes(app, {
        repository: deps.repository,
        domainMapStore,
        skillStore,
        growthStore,
        growthSettingsStore,
        freshnessMonitor,
        distillationCoordinator,
        broadcast: deps.broadcast
      })
    },
    async stop() {
      await distillationCoordinator.stop()
      await freshnessMonitor.stop()
    }
  }
}
