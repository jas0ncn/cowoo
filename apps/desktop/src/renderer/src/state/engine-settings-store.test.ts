import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { beforeEach, expect, it, vi } from 'vitest'

const { fetchDaemon } = vi.hoisted(() => ({ fetchDaemon: vi.fn() }))
vi.mock('@/lib/daemon-client', () => ({ daemonFetch: fetchDaemon }))

import { useEngineSettingsStore } from './engine-settings-store'

const values = new Map<string, string>()
const daemon = {} as DaemonRuntimeInfo

beforeEach(() => {
  values.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    }
  })
  useEngineSettingsStore.setState({ modelCatalogs: {} })
  fetchDaemon.mockReset()
})

it('makes refreshed models available to selectors and restores them on reload', async () => {
  const catalog = {
    engine: 'opencode' as const,
    defaultModel: null,
    models: [{ id: 'provider/model', label: 'Model', reasoningLevels: ['high'] }]
  }

  useEngineSettingsStore.getState().setRefreshedCatalog(catalog)
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode).toEqual(catalog)

  useEngineSettingsStore.setState({ modelCatalogs: {} })
  fetchDaemon.mockImplementation(async (_daemon, path: string) =>
    path === '/api/models' ? { catalogs: {} } : { settings: {}, engines: [] }
  )
  await useEngineSettingsStore.getState().loadFromDaemon(daemon)
  expect(useEngineSettingsStore.getState().modelCatalogs.opencode).toEqual(catalog)
})
