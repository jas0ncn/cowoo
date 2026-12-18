import {
  createDefaultEngineCliSettings,
  type AllEngineCliSettings,
  type DaemonRuntimeInfo,
  type EngineKind,
  type CreateCustomEngineInput,
  type EngineModelCatalog,
  type EngineProbeStatus,
  type UpdateEngineCliSettingsInput
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'

function withProbeDefaults(
  catalogs: Partial<Record<EngineKind, EngineModelCatalog>>,
  engines: readonly EngineProbeStatus[]
): Partial<Record<EngineKind, EngineModelCatalog>> {
  const result = { ...catalogs }
  for (const probe of engines) {
    if (!probe.defaultModel) continue
    const catalog = result[probe.engine]
    result[probe.engine] = catalog
      ? { ...catalog, defaultModel: probe.defaultModel }
      : { engine: probe.engine, defaultModel: probe.defaultModel, models: [] }
  }
  return result
}

interface EngineSettingsState {
  engines: EngineProbeStatus[]
  engineSettings: AllEngineCliSettings
  modelCatalogs: Partial<Record<EngineKind, EngineModelCatalog>>
  refreshing: boolean

  createCustomEngine(daemon: DaemonRuntimeInfo, input: CreateCustomEngineInput): Promise<void>
  reorderEngines(daemon: DaemonRuntimeInfo, order: EngineKind[]): Promise<void>
  loadFromDaemon(daemon: DaemonRuntimeInfo): Promise<void>
  syncModelCatalogs(daemon: DaemonRuntimeInfo): Promise<void>
  updateEngineSettings(
    daemon: DaemonRuntimeInfo,
    engine: EngineKind,
    patch: UpdateEngineCliSettingsInput
  ): Promise<void>
  refreshEngines(daemon: DaemonRuntimeInfo): Promise<void>
  refreshModelCatalog(daemon: DaemonRuntimeInfo, engine: EngineKind): Promise<void>
  setRefreshedCatalog(catalog: EngineModelCatalog): void
}

export const useEngineSettingsStore = create<EngineSettingsState>((set) => ({
  engines: [],
  engineSettings: createDefaultEngineCliSettings(),
  modelCatalogs: {},
  refreshing: false,

  setRefreshedCatalog(catalog) {
    set((state) => ({
      modelCatalogs: withProbeDefaults(
        { ...state.modelCatalogs, [catalog.engine]: catalog },
        state.engines
      )
    }))
  },

  async loadFromDaemon(daemon) {
    const [engineSettingsRes, modelsRes] = await Promise.all([
      daemonFetch<{ settings: AllEngineCliSettings; engines: EngineProbeStatus[] }>(
        daemon,
        '/api/settings/engines'
      ),
      daemonFetch<{ catalogs: Partial<Record<EngineKind, EngineModelCatalog>> }>(
        daemon,
        '/api/models'
      )
    ])
    set({
      engines: engineSettingsRes.engines,
      engineSettings: engineSettingsRes.settings,
      modelCatalogs: withProbeDefaults(modelsRes.catalogs, engineSettingsRes.engines)
    })
  },

  async syncModelCatalogs(daemon) {
    const modelsRes = await daemonFetch<{
      catalogs: Partial<Record<EngineKind, EngineModelCatalog>>
    }>(daemon, '/api/models')
    set((state) => ({ modelCatalogs: withProbeDefaults(modelsRes.catalogs, state.engines) }))
  },

  async createCustomEngine(daemon, input) {
    const { settings, engines } = await daemonFetch<{
      settings: AllEngineCliSettings
      engines: EngineProbeStatus[]
    }>(daemon, '/api/settings/engines', { method: 'POST', body: JSON.stringify(input) })
    set({ engineSettings: settings, engines })
  },

  async updateEngineSettings(daemon, engine, patch) {
    const res = await daemonFetch<{ settings: AllEngineCliSettings; engines: EngineProbeStatus[] }>(
      daemon,
      `/api/settings/engines/${encodeURIComponent(engine)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch)
      }
    )
    set({ engineSettings: res.settings, engines: res.engines })
    if (
      patch.executableOverride !== undefined ||
      patch.preferredSource !== undefined ||
      patch.extraArgs !== undefined ||
      patch.env !== undefined ||
      patch.enabled !== undefined
    ) {
      const modelsRes = await daemonFetch<{
        catalogs: Partial<Record<EngineKind, EngineModelCatalog>>
      }>(daemon, '/api/models')
      set({ modelCatalogs: withProbeDefaults(modelsRes.catalogs, res.engines) })
    }
  },

  async reorderEngines(daemon, order) {
    const { engines } = await daemonFetch<{ engines: EngineProbeStatus[] }>(
      daemon,
      '/api/settings/engines/order',
      { method: 'PUT', body: JSON.stringify({ order }) }
    )
    set({ engines })
  },

  async refreshEngines(daemon) {
    set({ refreshing: true })
    try {
      const [res, modelsRes] = await Promise.all([
        daemonFetch<{ settings: AllEngineCliSettings; engines: EngineProbeStatus[] }>(
          daemon,
          '/api/engines/refresh',
          { method: 'POST' }
        ),
        daemonFetch<{ catalogs: Partial<Record<EngineKind, EngineModelCatalog>> }>(
          daemon,
          '/api/models'
        )
      ])
      set({
        engineSettings: res.settings,
        engines: res.engines,
        modelCatalogs: withProbeDefaults(modelsRes.catalogs, res.engines)
      })
    } finally {
      set({ refreshing: false })
    }
  },

  async refreshModelCatalog(daemon, engine) {
    const { catalog } = await daemonFetch<{ catalog: EngineModelCatalog }>(
      daemon,
      `/api/models/${encodeURIComponent(engine)}/refresh`,
      { method: 'POST' }
    )
    useEngineSettingsStore.getState().setRefreshedCatalog(catalog)
  }
}))
