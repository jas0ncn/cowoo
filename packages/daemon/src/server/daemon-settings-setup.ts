import type { DaemonWsEvent } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  createDaemonModelSync,
  probeSummaries,
  type DaemonModelSync
} from '../engine-models/create-model-sync-service.js'
import type { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import type { EngineAuthentication } from '../engines/engine-authentication.js'
import type { EngineInstaller } from '../engines/engine-installer.js'
import type { EngineOperations } from '../engines/engine-operations.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { registerProjectAndSettingsRoutes } from './daemon-settings-routes.js'

export function setupDaemonSettingsRoutes(options: {
  getProjectDirectory: () => string
  readonly app: Hono
  readonly repository: ProjectRepository
  readonly engineSettingsStore: EngineSettingsStore
  readonly engineQuotaService: EngineQuotaService
  readonly engineInstaller: EngineInstaller
  readonly engineOperations: EngineOperations
  readonly engineAuthentication: EngineAuthentication
  readonly paths: CowooPaths
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly hasActiveClients: () => boolean
  readonly log?: DaemonLogWriter
}): {
  getEngineProbes: ReturnType<typeof registerProjectAndSettingsRoutes>
  modelCatalogSync: DaemonModelSync
} {
  const modelCatalogSync = createDaemonModelSync({
    engineSettingsStore: options.engineSettingsStore,
    paths: options.paths,
    broadcast: options.broadcast,
    resolveNodeExecutable: options.engineInstaller.resolveNodeExecutable,
    hasActiveClients: options.hasActiveClients,
    log: options.log
  })
  const getEngineProbes = registerProjectAndSettingsRoutes(
    options.app,
    options.repository,
    options.engineSettingsStore,
    options.engineQuotaService,
    options.engineInstaller,
    options.engineOperations,
    options.engineAuthentication,
    modelCatalogSync.service,
    options.getProjectDirectory
  )
  modelCatalogSync.setProbes(async () => probeSummaries(await getEngineProbes()))
  modelCatalogSync.service.start()
  return { getEngineProbes, modelCatalogSync }
}
