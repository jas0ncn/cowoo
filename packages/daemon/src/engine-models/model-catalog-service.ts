import { createHash } from 'node:crypto'
import {
  configuredEngineExecutable,
  type DaemonWsEvent,
  type EngineCliSettings,
  type EngineKind,
  type EngineModelCatalog
} from '@cowoo/shared'
import {
  loadAllEngineModelCatalogs,
  refreshEngineModels,
  type EngineNodeExecutableResolver
} from '@cowoo/agent-engine'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { ModelCatalogStore } from './model-catalog-store.js'

const DEFAULT_STALE_AFTER_MS = 12 * 60 * 60_000
const DEFAULT_CHECK_INTERVAL_MS = 60 * 60_000
const DEFAULT_RETRY_DELAY_MS = 15 * 60_000

export interface EngineProbeSummary {
  readonly engine: EngineKind
  readonly available: boolean
  readonly supportsModelDiscovery?: boolean
}

export interface EngineModelSyncServiceDeps {
  readonly engineSettingsStore: EngineSettingsStore
  readonly catalogStore: ModelCatalogStore
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly getProbes: () => Promise<readonly EngineProbeSummary[]>
  readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  readonly loadCatalogs?: typeof loadAllEngineModelCatalogs
  readonly refreshModels?: typeof refreshEngineModels
  readonly hasActiveClients?: () => boolean
  readonly onError?: (engine: EngineKind, error: unknown) => void
  readonly now?: () => number
  readonly staleAfterMs?: number
  readonly checkIntervalMs?: number
  readonly retryDelayMs?: number
}

export function engineModelSourceFingerprint(settings: EngineCliSettings): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        executable: configuredEngineExecutable(settings) ?? '',
        extraArgs: settings.extraArgs,
        env: Object.entries(settings.env).toSorted(([first], [second]) =>
          first.localeCompare(second)
        )
      })
    )
    .digest('hex')
}

export class EngineModelSyncService {
  private readonly loadCatalogs: typeof loadAllEngineModelCatalogs
  private readonly refreshModels: typeof refreshEngineModels
  private readonly now: () => number
  private readonly staleAfterMs: number
  private readonly retryDelayMs: number
  private readonly checkIntervalMs: number
  private readonly inFlight = new Map<EngineKind, Promise<EngineModelCatalog>>()
  private readonly retryAfter = new Map<EngineKind, number>()
  private checkTimer: ReturnType<typeof setInterval> | null = null
  private disposed = false

  constructor(private readonly deps: EngineModelSyncServiceDeps) {
    this.loadCatalogs = deps.loadCatalogs ?? loadAllEngineModelCatalogs
    this.refreshModels = deps.refreshModels ?? refreshEngineModels
    this.now = deps.now ?? Date.now
    this.staleAfterMs = deps.staleAfterMs ?? DEFAULT_STALE_AFTER_MS
    this.retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
    this.checkIntervalMs = deps.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS
  }

  start(): void {
    this.stop()
    this.disposed = false
    this.checkTimer = setInterval(() => {
      if (!this.disposed && (this.deps.hasActiveClients?.() ?? true)) {
        void this.refreshStale()
      }
    }, this.checkIntervalMs)
    this.checkTimer.unref?.()
  }

  stop(): void {
    this.disposed = true
    if (this.checkTimer) {
      clearInterval(this.checkTimer)
      this.checkTimer = null
    }
  }

  async getCatalogs(): Promise<Record<EngineKind, EngineModelCatalog>> {
    const settings = this.deps.engineSettingsStore.getAll()
    const stored = this.deps.catalogStore.getAll()
    const engines = Object.keys(settings) as EngineKind[]
    let base: Record<EngineKind, EngineModelCatalog> | undefined
    if (engines.some((engine) => !stored[engine])) {
      try {
        base = await this.loadCatalogs()
      } catch {
        base = undefined
      }
    }
    const catalogs = {} as Record<EngineKind, EngineModelCatalog>
    for (const engine of engines) {
      catalogs[engine] = stored[engine]?.catalog ??
        base?.[engine] ?? { engine, defaultModel: null, models: [] }
    }
    return catalogs
  }

  /** Refresh enabled, available engines whose cached catalog is missing, stale, or source-changed. */
  async refreshStale(): Promise<void> {
    const settings = this.deps.engineSettingsStore.getAll()
    const now = this.now()
    const candidates = (Object.entries(settings) as Array<[EngineKind, EngineCliSettings]>)
      .filter(([engine, entry]) => {
        if (!entry.enabled || !this.needsRefresh(engine, entry, now)) return false
        const retryAt = this.retryAfter.get(engine)
        return retryAt === undefined || now >= retryAt
      })
      .map(([engine]) => engine)
    if (candidates.length === 0) return

    const probes = await this.deps.getProbes().catch(() => [])
    const probesByEngine = new Map(probes.map((probe) => [probe.engine, probe]))
    await Promise.all(
      candidates.map(async (engine) => {
        const probe = probesByEngine.get(engine)
        if (!probe?.available || probe.supportsModelDiscovery === false) return
        try {
          await this.refreshEngine(engine)
        } catch (error) {
          this.deps.onError?.(engine, error)
        }
      })
    )
  }

  /** Force-refresh a single engine. Concurrent callers share the in-flight request. */
  refreshEngine(
    engine: EngineKind,
    options: { manual?: boolean; force?: boolean; signal?: AbortSignal } = {}
  ): Promise<EngineModelCatalog> {
    const existing = this.inFlight.get(engine)
    if (existing) return existing

    const force = options.manual === true || options.force === true
    const now = this.now()
    if (!force) {
      const retryAt = this.retryAfter.get(engine)
      if (retryAt !== undefined && now < retryAt) {
        const stored = this.deps.catalogStore.get(engine)
        if (stored) return Promise.resolve(stored.catalog)
        return Promise.reject(new Error('Model sync is cooling down after a recent failure.'))
      }
      const settings = this.deps.engineSettingsStore.get(engine)
      if (!this.needsRefresh(engine, settings, now)) {
        const stored = this.deps.catalogStore.get(engine)
        if (stored) return Promise.resolve(stored.catalog)
      }
    }

    const settings = this.deps.engineSettingsStore.get(engine)
    const fingerprint = engineModelSourceFingerprint(settings)
    const promise = (async () => {
      try {
        const catalog = await this.refreshModels(
          engine,
          settings,
          this.deps.resolveNodeExecutable,
          options.signal
        )
        await this.deps.catalogStore.set(engine, {
          catalog,
          lastSyncedAt: this.now(),
          fingerprint
        })
        this.retryAfter.delete(engine)
        if (!this.disposed) {
          this.deps.broadcast({ kind: 'engine_models_updated', catalog })
        }
        return catalog
      } catch (error) {
        this.retryAfter.set(engine, this.now() + this.retryDelayMs)
        throw error
      }
    })()
    this.inFlight.set(engine, promise)
    const clear = () => this.inFlight.delete(engine)
    void promise.then(clear, clear)
    return promise
  }

  requestStaleRefresh(): void {
    void this.refreshStale()
  }

  requestForceRefresh(engine: EngineKind): void {
    void this.refreshEngine(engine, { force: true }).catch((error) => {
      this.deps.onError?.(engine, error)
    })
  }

  private needsRefresh(engine: EngineKind, settings: EngineCliSettings, now: number): boolean {
    const stored = this.deps.catalogStore.get(engine)
    if (!stored) return true
    if (stored.fingerprint !== engineModelSourceFingerprint(settings)) return true
    return now - stored.lastSyncedAt >= this.staleAfterMs
  }
}
