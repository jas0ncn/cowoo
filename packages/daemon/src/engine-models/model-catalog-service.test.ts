import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DaemonWsEvent, EngineKind, EngineModelCatalog } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { ModelCatalogStore } from './model-catalog-store.js'
import { EngineModelSyncService, engineModelSourceFingerprint } from './model-catalog-service.js'

const tempDirs: string[] = []

function makePaths() {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-model-sync-'))
  tempDirs.push(dir)
  return resolveCowooPaths(dir)
}

function catalog(engine: EngineKind, model = `${engine}-model`): EngineModelCatalog {
  return { engine, defaultModel: model, models: [{ id: model, label: model }] }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('ModelCatalogStore', () => {
  it('persists refreshed catalogs with owner-only permissions and survives reload', async () => {
    const paths = makePaths()
    const store = new ModelCatalogStore(paths)
    const entry = {
      catalog: catalog('opencode'),
      lastSyncedAt: 123,
      fingerprint: 'source-a'
    }
    await store.set('opencode', entry)
    expect(statSync(join(paths.rootDir, 'model-catalogs.json')).mode & 0o777).toBe(0o600)

    expect(new ModelCatalogStore(paths).get('opencode')).toEqual(entry)
    await store.remove('opencode')
    expect(new ModelCatalogStore(paths).get('opencode')).toBeUndefined()
  })
})

describe('EngineModelSyncService', () => {
  it('serves persisted catalogs and falls back to local catalogs when none exist', async () => {
    const paths = makePaths()
    const settings = new EngineSettingsStore(paths)
    const store = new ModelCatalogStore(paths)
    await store.set('opencode', {
      catalog: catalog('opencode', 'persisted'),
      lastSyncedAt: 100,
      fingerprint: engineModelSourceFingerprint(settings.get('opencode'))
    })
    const loadCatalogs = vi.fn(async () => ({
      ...(Object.fromEntries(
        [
          'claude',
          'codex',
          'antigravity',
          'opencode',
          'cursor',
          'deepseek_harness',
          'pi',
          'acp_custom'
        ].map((engine) => [engine, catalog(engine as EngineKind, 'local')])
      ) as Record<EngineKind, EngineModelCatalog>),
      'custom:Test': catalog('opencode', 'local') as EngineModelCatalog
    }))
    const service = new EngineModelSyncService({
      engineSettingsStore: settings,
      catalogStore: store,
      broadcast: () => {},
      getProbes: async () => [],
      loadCatalogs: loadCatalogs as never,
      refreshModels: vi.fn() as never
    })

    const catalogs = await service.getCatalogs()
    expect(catalogs.opencode.defaultModel).toBe('persisted')
    expect(catalogs.claude.defaultModel).toBe('local')
  })

  it('refreshes missing, stale, and source-changed catalogs for enabled available engines', async () => {
    const paths = makePaths()
    const settings = new EngineSettingsStore(paths)
    await settings.update('claude', { enabled: false })
    await settings.update('cursor', { enabled: true })
    const store = new ModelCatalogStore(paths)
    const freshFingerprint = engineModelSourceFingerprint(settings.get('opencode'))
    await store.set('opencode', {
      catalog: catalog('opencode', 'fresh'),
      lastSyncedAt: 1_000,
      fingerprint: freshFingerprint
    })
    await store.set('codex', {
      catalog: catalog('codex', 'old'),
      lastSyncedAt: 1_000,
      fingerprint: 'changed-source'
    })
    const events: DaemonWsEvent[] = []
    const refreshModels = vi.fn(async (engine: EngineKind) => catalog(engine, `${engine}-new`))
    const service = new EngineModelSyncService({
      engineSettingsStore: settings,
      catalogStore: store,
      broadcast: (event) => events.push(event),
      getProbes: async () => [
        { engine: 'claude', available: true, supportsModelDiscovery: true },
        { engine: 'codex', available: true, supportsModelDiscovery: true },
        { engine: 'cursor', available: true, supportsModelDiscovery: true },
        { engine: 'opencode', available: true, supportsModelDiscovery: true }
      ],
      refreshModels: refreshModels as never,
      now: () => 2_000,
      staleAfterMs: 10_000
    })

    await service.refreshStale()

    const refreshed = refreshModels.mock.calls.map(([engine]) => engine)
    expect(refreshed).toContain('cursor')
    expect(refreshed).toContain('codex')
    expect(refreshed).not.toContain('claude')
    expect(refreshed).not.toContain('opencode')
    expect(events.map((event) => event.kind)).toContain('engine_models_updated')
    expect(new ModelCatalogStore(paths).get('cursor')?.catalog.defaultModel).toBe('cursor-new')
  })

  it('deduplicates manual refreshes and backs off automatic retries after failure', async () => {
    const paths = makePaths()
    const settings = new EngineSettingsStore(paths)
    const store = new ModelCatalogStore(paths)
    let now = 1_000
    const refreshModels = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(catalog('opencode', 'ok'))
    const service = new EngineModelSyncService({
      engineSettingsStore: settings,
      catalogStore: store,
      broadcast: () => {},
      getProbes: async () => [
        { engine: 'opencode', available: true, supportsModelDiscovery: true }
      ],
      refreshModels: refreshModels as never,
      now: () => now,
      retryDelayMs: 500
    })

    await expect(service.refreshEngine('opencode')).rejects.toThrow('offline')
    now = 1_200
    await service.refreshStale()
    expect(refreshModels).toHaveBeenCalledTimes(1)

    now = 2_000
    const [first, second] = await Promise.all([
      service.refreshEngine('opencode', { manual: true }),
      service.refreshEngine('opencode', { manual: true })
    ])
    expect(first.defaultModel).toBe('ok')
    expect(second.defaultModel).toBe('ok')
    expect(refreshModels).toHaveBeenCalledTimes(2)
  })
})
