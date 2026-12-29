import { diagnosticErrorCode, type DaemonWsEvent, type EngineKind } from '@cowoo/shared'
import { cacheReasoningCatalog, type EngineNodeExecutableResolver } from '@cowoo/agent-engine'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { ModelCatalogStore } from './model-catalog-store.js'
import {
  engineModelSourceFingerprint,
  EngineModelSyncService,
  type EngineProbeSummary
} from './model-catalog-service.js'

export interface DaemonModelSync {
  readonly service: EngineModelSyncService
  setProbes(getProbes: () => Promise<readonly EngineProbeSummary[]>): void
}

export function createDaemonModelSync(options: {
  readonly engineSettingsStore: EngineSettingsStore
  readonly paths: CowooPaths
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  readonly hasActiveClients?: () => boolean
  readonly log?: DaemonLogWriter
}): DaemonModelSync {
  let readProbes: (() => Promise<readonly EngineProbeSummary[]>) | undefined
  const catalogStore = ModelCatalogStore.forPaths(options.paths)
  for (const engine of ['codex', 'trae', 'pi'] as const) {
    const stored = catalogStore.get(engine)
    const matches =
      stored &&
      stored.fingerprint === engineModelSourceFingerprint(options.engineSettingsStore.get(engine))
    cacheReasoningCatalog(engine, matches ? stored.catalog : undefined)
  }
  const service = new EngineModelSyncService({
    engineSettingsStore: options.engineSettingsStore,
    catalogStore,
    broadcast: options.broadcast,
    getProbes: async () => (await readProbes?.()) ?? [],
    resolveNodeExecutable: options.resolveNodeExecutable,
    hasActiveClients: options.hasActiveClients,
    onError: (engine, error) =>
      options.log?.({
        event: 'engine_models_refresh_failed',
        engine,
        code: diagnosticErrorCode(error)
      })
  })
  return {
    service,
    setProbes(getProbes) {
      readProbes = getProbes
    }
  }
}

export function probeSummaries(
  probes: ReadonlyArray<{
    readonly engine: EngineKind
    readonly available: boolean
    readonly supportsModelDiscovery?: boolean
  }>
): EngineProbeSummary[] {
  return probes.map(({ engine, available, supportsModelDiscovery }) => ({
    engine,
    available,
    supportsModelDiscovery
  }))
}
