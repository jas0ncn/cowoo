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

const MODEL_CATALOG_STORAGE_KEY = 'cowoo.ui.refreshedModelCatalogs'

function readRefreshedCatalogs(): Partial<Record<EngineKind, EngineModelCatalog>> {
  try {
    return JSON.parse(window.localStorage.getItem(MODEL_CATALOG_STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

function mergeRefreshedCatalogs(
  catalogs: Partial<Record<EngineKind, EngineModelCatalog>>,
  refreshed = readRefreshedCatalogs()
): Partial<Record<EngineKind, EngineModelCatalog>> {
  for (const [engine, catalog] of Object.entries(refreshed)) {
    if (!catalog || !Array.isArray(catalog.models)) continue
    if (engine === 'codex') {
      const local = catalogs.codex
      refreshed.codex = {
        ...catalog,
        defaultModel: local?.defaultModel ?? catalog.defaultModel,
        models: catalog.models.map((model) => {
          const option = local?.models.find((item) => item.id === model.id)
          return {
            ...model,
            reasoningLevels: option?.reasoningLevels,
            defaultReasoning: option?.defaultReasoning
          }
        })
      }
    }
  }
  return { ...catalogs, ...refreshed }
}

interface EngineSettingsState {
  engines: EngineProbeStatus[]
  engineSettings: AllEngineCliSettings
  modelCatalogs: Partial<Record<EngineKind, EngineModelCatalog>>
  refreshing: boolean

  createCustomEngine(daemon: DaemonRuntimeInfo, input: CreateCustomEngineInput): Promise<void>
  installEngine(daemon: DaemonRuntimeInfo, engine: EngineKind): Promise<void>
  reorderEngines(daemon: DaemonRuntimeInfo, order: EngineKind[]): Promise<void>
  loadFromDaemon(daemon: DaemonRuntimeInfo): Promise<void>
  updateEngineSettings(
    daemon: DaemonRuntimeInfo,
    engine: EngineKind,
    patch: UpdateEngineCliSettingsInput
  ): Promise<void>
  refreshEngines(daemon: DaemonRuntimeInfo): Promise<void>
  setRefreshedCatalog(catalog: EngineModelCatalog): void
}

export const useEngineSettingsStore = create<EngineSettingsState>((set) => ({
  engines: [],
  engineSettings: createDefaultEngineCliSettings(),
  modelCatalogs: {},
  refreshing: false,

  setRefreshedCatalog(catalog) {
    const refreshed = { ...readRefreshedCatalogs(), [catalog.engine]: catalog }
    try {
      window.localStorage.setItem(MODEL_CATALOG_STORAGE_KEY, JSON.stringify(refreshed))
    } catch {
      // Keep the refreshed catalog in memory if storage is unavailable.
    }
    set((state) => ({ modelCatalogs: mergeRefreshedCatalogs(state.modelCatalogs, refreshed) }))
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
      modelCatalogs: mergeRefreshedCatalogs(modelsRes.catalogs)
    })
  },

  async createCustomEngine(daemon, input) {
    const { settings, engines } = await daemonFetch<{
      settings: AllEngineCliSettings
      engines: EngineProbeStatus[]
    }>(daemon, '/api/settings/engines', { method: 'POST', body: JSON.stringify(input) })
    set({ engineSettings: settings, engines })
  },

  async installEngine(daemon, engine) {
    const { settings, engines } = await daemonFetch<{
      settings: AllEngineCliSettings
      engines: EngineProbeStatus[]
    }>(daemon, '/api/settings/engines/' + encodeURIComponent(engine) + '/install', {
      method: 'POST'
    })
    set((state) => ({
      engineSettings: { ...state.engineSettings, [engine]: settings[engine]! },
      engines: engines.map((probe) =>
        probe.engine === engine
          ? probe
          : (state.engines.find((previous) => previous.engine === probe.engine) ?? probe)
      )
    }))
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
    if (patch.executableOverride !== undefined) {
      const modelsRes = await daemonFetch<{
        catalogs: Partial<Record<EngineKind, EngineModelCatalog>>
      }>(daemon, '/api/models')
      set({ modelCatalogs: mergeRefreshedCatalogs(modelsRes.catalogs) })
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
        modelCatalogs: mergeRefreshedCatalogs(modelsRes.catalogs)
      })
    } finally {
      set({ refreshing: false })
    }
  }
}))
