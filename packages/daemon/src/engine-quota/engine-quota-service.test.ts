import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DaemonWsEvent, EngineQuotaSnapshot } from '@cowoo/shared'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { EngineQuotaService } from './engine-quota-service.js'
import { makeQuotaError, makeQuotaSnapshot } from '@cowoo/agent-engine'

const tempDirs: string[] = []

function createTempStore() {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-quota-test-'))
  tempDirs.push(dir)
  return new EngineSettingsStore(resolveCowooPaths(dir))
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('EngineQuotaService', () => {
  it('filters snapshots by enabled engines and respects engine order', async () => {
    const store = createTempStore()
    await store.update('codex', { enabled: false })
    await store.reorder(['antigravity', 'cursor', 'trae', 'claude'])

    const service = new EngineQuotaService({
      engineSettingsStore: store,
      broadcast: () => {},
      hasActiveClients: () => true
    })

    const snapshots = service.getSnapshots()
    expect(snapshots.map((s) => s.engine)).toEqual(['antigravity', 'cursor', 'trae', 'claude'])
  })

  it('deduplicates concurrent refreshes per engine (single-flight)', async () => {
    const store = createTempStore()
    let resolveFetch!: (value: EngineQuotaSnapshot) => void
    const claudeFetcher = vi.fn(
      () =>
        new Promise<EngineQuotaSnapshot>((resolve) => {
          resolveFetch = resolve
        })
    )

    const service = new EngineQuotaService({
      engineSettingsStore: store,
      broadcast: () => {},
      hasActiveClients: () => true,
      fetchers: { claude: claudeFetcher }
    })

    const p1 = service.refreshEngine('claude')
    const p2 = service.refreshEngine('claude')
    expect(claudeFetcher).toHaveBeenCalledTimes(1)

    resolveFetch(
      makeQuotaSnapshot('claude', 'ok', {
        session: { usedPercent: 20, windowMinutes: 300, resetsAt: null },
        updatedAt: 1000
      })
    )
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.session?.usedPercent).toBe(20)
    expect(r2.session?.usedPercent).toBe(20)
  })

  it('skips automatic refresh during retryAt backoff, but allows manual refresh', async () => {
    const store = createTempStore()
    let nowMs = 10_000
    const codexFetcher = vi
      .fn()
      .mockResolvedValueOnce(
        makeQuotaError('codex', 'rate_limited', 'Limited', nowMs, { retryAt: 60_000 })
      )
      .mockResolvedValueOnce(
        makeQuotaSnapshot('codex', 'ok', {
          session: { usedPercent: 15, windowMinutes: 300, resetsAt: null },
          updatedAt: 20_000
        })
      )

    const service = new EngineQuotaService({
      engineSettingsStore: store,
      broadcast: () => {},
      hasActiveClients: () => true,
      now: () => nowMs,
      fetchers: { codex: codexFetcher }
    })

    await service.refreshEngine('codex', { manual: false })
    expect(codexFetcher).toHaveBeenCalledTimes(1)

    nowMs = 20_000
    await service.refreshEngine('codex', { manual: false })
    expect(codexFetcher).toHaveBeenCalledTimes(1)

    await service.refreshEngine('codex', { manual: true })
    expect(codexFetcher).toHaveBeenCalledTimes(2)
    expect(service.getSnapshots().find((s) => s.engine === 'codex')?.status).toBe('ok')
  })

  it('redacts credential errors and permits a retry after synchronous provider failure', async () => {
    const events: DaemonWsEvent[] = []
    const cursor = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('private-credential-detail')
      })
      .mockResolvedValueOnce(makeQuotaSnapshot('cursor', 'ok', { planLabel: 'Pro' }))
    const service = new EngineQuotaService({
      engineSettingsStore: createTempStore(),
      broadcast: (event) => events.push(event),
      hasActiveClients: () => true,
      fetchers: { cursor }
    })
    const failure = await service.refreshEngine('cursor')
    expect(failure.status).toBe('error')
    expect(JSON.stringify([failure, events])).not.toContain('private-credential-detail')
    expect((await service.refreshEngine('cursor')).planLabel).toBe('Pro')
  })

  it('broadcasts live quota updates and preserves last-known windows on transient error', async () => {
    const store = createTempStore()
    const events: DaemonWsEvent[] = []
    const claudeFetcher = vi.fn(async () => makeQuotaError('claude', 'network', 'Offline', 2000))

    const service = new EngineQuotaService({
      engineSettingsStore: store,
      broadcast: (event) => events.push(event),
      hasActiveClients: () => true,
      now: () => 2000,
      fetchers: { claude: claudeFetcher }
    })

    service.recordLiveQuota('claude', {
      session: { usedPercent: 45, windowMinutes: 300, resetsAt: 9000 }
    })
    expect(events.at(-1)?.kind).toBe('engine_quota_updated')

    const afterError = await service.refreshEngine('claude', { manual: true })
    expect(afterError.status).toBe('error')
    expect(afterError.session?.usedPercent).toBe(45)
  })

  it('refreshes TRAE CLI quota and isolates live updates from Codex', async () => {
    const store = createTempStore()
    const traeFetcher = vi.fn(async () =>
      makeQuotaSnapshot('trae', 'ok', {
        planLabel: 'Agent Plan',
        buckets: [
          {
            id: 'monthly',
            label: 'Monthly',
            group: null,
            usedPercent: 12,
            windowMinutes: 43_200,
            resetsAt: 90_000
          }
        ],
        updatedAt: 3000
      })
    )
    const service = new EngineQuotaService({
      engineSettingsStore: store,
      broadcast: () => {},
      hasActiveClients: () => true,
      now: () => 4000,
      fetchers: { trae: traeFetcher }
    })

    const fetched = await service.refreshEngine('trae', { manual: true })
    expect(fetched).toMatchObject({
      engine: 'trae',
      status: 'ok',
      planLabel: 'Agent Plan',
      buckets: [{ id: 'monthly', usedPercent: 12 }]
    })

    service.recordLiveQuota('trae', {
      session: { usedPercent: 33, windowMinutes: 300, resetsAt: 12_000 }
    })
    const snapshots = service.getSnapshots()
    expect(snapshots.find((s) => s.engine === 'trae')).toMatchObject({
      status: 'ok',
      planLabel: 'Agent Plan',
      session: { usedPercent: 33 },
      buckets: [{ id: 'monthly', usedPercent: 12 }]
    })
    expect(snapshots.find((s) => s.engine === 'codex')?.status).toBe('idle')
  })
})
