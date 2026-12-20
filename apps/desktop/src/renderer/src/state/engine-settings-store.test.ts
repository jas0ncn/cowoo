import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { beforeEach, expect, it, vi } from 'vitest'

const { fetchDaemon } = vi.hoisted(() => ({ fetchDaemon: vi.fn() }))
vi.mock('@/lib/daemon-client', () => ({ daemonFetch: fetchDaemon }))

import { useEngineSettingsStore } from './engine-settings-store'

const daemon = {} as DaemonRuntimeInfo
const catalog = {
  engine: 'opencode' as const,
  defaultModel: null,
  models: [{ id: 'provider/model', label: 'Model', reasoningLevels: ['high'] }]
}

beforeEach(() => {
  useEngineSettingsStore.setState({ engines: [], modelCatalogs: {} })
  fetchDaemon.mockReset()
})

it('loads model catalogs from the daemon and applies pushed updates', async () => {
  fetchDaemon.mockImplementation(async (_daemon, path: string) =>
    path === '/api/models' ? { catalogs: { opencode: catalog } } : { settings: {}, engines: [] }
  )
  await useEngineSettingsStore.getState().loadFromDaemon(daemon)
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode).toEqual(catalog)

  useEngineSettingsStore.getState().setRefreshedCatalog(catalog)
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode).toEqual(catalog)
})

it('refreshes a single engine catalog through the daemon and stores the result', async () => {
  fetchDaemon.mockResolvedValue({ catalog })
  await useEngineSettingsStore.getState().refreshModelCatalog(daemon, 'opencode')
  expect(fetchDaemon).toHaveBeenCalledWith(
    daemon,
    '/api/models/opencode/refresh',
    expect.objectContaining({ method: 'POST' })
  )
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode).toEqual(catalog)
})

it('uses engine probe default models when a catalog has no default', async () => {
  fetchDaemon.mockImplementation(async (_daemon, path: string) =>
    path === '/api/models'
      ? { catalogs: { opencode: { ...catalog, defaultModel: null } } }
      : {
          settings: {},
          engines: [
            {
              engine: 'opencode',
              transport: 'acp',
              available: true,
              executablePath: '/bin/opencode',
              version: '2.0.0',
              defaultModel: 'provider/engine-default'
            }
          ]
        }
  )
  await useEngineSettingsStore.getState().loadFromDaemon(daemon)
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode?.defaultModel).toBe(
    'provider/engine-default'
  )
})

it('syncs model catalogs without reloading engine settings', async () => {
  fetchDaemon.mockResolvedValue({ catalogs: { opencode: catalog } })
  await useEngineSettingsStore.getState().syncModelCatalogs(daemon)
  expect(fetchDaemon).toHaveBeenCalledTimes(1)
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode).toEqual(catalog)
})

it('stores refreshed TRAE CLI catalog reasoning levels', async () => {
  const traeCatalog = {
    engine: 'trae' as const,
    defaultModel: 'trae-pro',
    models: [
      {
        id: 'trae-pro',
        label: 'TRAE Pro',
        reasoningLevels: ['low', 'medium', 'high'],
        defaultReasoning: 'medium'
      }
    ]
  }

  fetchDaemon.mockResolvedValue({ catalog: traeCatalog })
  await useEngineSettingsStore.getState().refreshModelCatalog(daemon, 'trae')
  expect(fetchDaemon).toHaveBeenCalledWith(
    daemon,
    '/api/models/trae/refresh',
    expect.objectContaining({ method: 'POST' })
  )
  expect(useEngineSettingsStore.getState().modelCatalogs.trae).toEqual(traeCatalog)
})
