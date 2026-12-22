import { randomUUID } from 'node:crypto'
import type {
  EngineInstallPreview,
  EngineKind,
  EngineOperation,
  EngineOperationError,
  EngineOperationKind
} from '@cowoo/shared'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { EngineInstaller } from './engine-installer.js'

const REQUEST_HISTORY_LIMIT = 128

interface RequestedEngineUpdate {
  readonly target: string
  run(signal: AbortSignal): Promise<EngineOperationError | undefined>
}

export class EngineOperations {
  private readonly operations = new Map<EngineKind, EngineOperation>()
  private readonly requestHistory = new Map<string, EngineOperation>()
  private readonly active = new Map<EngineKind, number>()
  private readonly jobs = new Set<Promise<void>>()
  private readonly updateTargets = new WeakMap<EngineOperation, string>()
  private readonly shutdown = new AbortController()
  private stopping = false

  constructor(
    private readonly installer: Pick<EngineInstaller, 'preview' | 'install' | 'uninstall' | 'stop'>,
    private readonly settings: EngineSettingsStore,
    readonly retireSessions?: (engine: EngineKind) => Promise<void>
  ) {}

  list(): EngineOperation[] {
    return [...this.operations.values()]
  }

  async stop(): Promise<void> {
    this.stopping = true
    this.shutdown.abort()
    await Promise.allSettled([this.installer.stop(), ...this.jobs])
  }

  preview(engine: EngineKind): Promise<EngineInstallPreview | null> {
    return this.installer.preview(engine, !this.settings.get(engine).executableOverride)
  }

  readonly acquire = (engine: EngineKind): (() => void) => {
    if (this.stopping) throw new Error('Daemon shutting down')
    const operation = this.operations.get(engine)
    if (operation?.status === 'running' && operation.kind !== 'install') {
      throw new Error(
        'Wait for the engine update or uninstall to finish before starting another task.'
      )
    }
    this.active.set(engine, (this.active.get(engine) ?? 0) + 1)
    return () => {
      const count = this.active.get(engine) ?? 0
      if (count <= 1) this.active.delete(engine)
      else this.active.set(engine, count - 1)
    }
  }

  start(
    engine: EngineKind,
    kind: EngineOperationKind,
    onChanged: () => void,
    requestId?: string,
    update?: RequestedEngineUpdate
  ): EngineOperation | null {
    if (this.stopping || (kind === 'update' && !update)) return null
    const previousRequest = requestId && this.requestHistory.get(requestId)
    if (previousRequest) {
      return previousRequest.engine === engine &&
        previousRequest.kind === kind &&
        this.updateTargets.get(previousRequest) === update?.target
        ? previousRequest
        : null
    }
    const current = this.operations.get(engine)
    if (current?.status === 'running') {
      if (current.kind !== kind || this.updateTargets.get(current) !== update?.target) return null
      if (requestId) this.recordRequest(requestId, current)
      return current
    }
    const installed = this.settings.get(engine).managedInstallation
    if (
      current?.status === 'succeeded' &&
      current.kind === kind &&
      ((kind === 'install' && installed) || (kind === 'uninstall' && !installed))
    ) {
      if (requestId) this.recordRequest(requestId, current)
      return current
    }

    const operation: EngineOperation = {
      id: requestId ?? randomUUID(),
      engine,
      kind,
      status: 'running'
    }
    this.operations.set(engine, operation)
    if (update) this.updateTargets.set(operation, update.target)
    if (requestId) this.recordRequest(requestId, operation)
    const job = this.perform(engine, kind, update).then(
      (error) => {
        this.finish(operation, error)
        if (!this.stopping && (!error || kind === 'update')) {
          try {
            onChanged()
          } catch {
            // Keep the completed operation readable when an observer fails.
          }
        }
      },
      () => this.finish(operation, 'operation-failed')
    )
    this.jobs.add(job)
    void job.finally(() => this.jobs.delete(job))
    return operation
  }

  private recordRequest(requestId: string, operation: EngineOperation): void {
    this.requestHistory.set(requestId, operation)
    if (this.requestHistory.size <= REQUEST_HISTORY_LIMIT) return
    let first: string | undefined
    for (const [id, previous] of this.requestHistory) {
      first ??= id
      if (previous.status === 'running') continue
      this.requestHistory.delete(id)
      return
    }
    if (first) this.requestHistory.delete(first)
  }

  private finish(operation: EngineOperation, error?: EngineOperationError): void {
    const result: EngineOperation = {
      ...operation,
      status: error ? 'failed' : 'succeeded',
      error
    }
    this.operations.set(operation.engine, result)
    const target = this.updateTargets.get(operation)
    if (target) this.updateTargets.set(result, target)
    for (const [requestId, entry] of this.requestHistory) {
      if (entry.id === operation.id) this.requestHistory.set(requestId, result)
    }
  }

  private async perform(
    engine: EngineKind,
    kind: EngineOperationKind,
    update?: RequestedEngineUpdate
  ): Promise<EngineOperationError | undefined> {
    if (kind === 'update') {
      if (this.active.has(engine)) return 'engine-in-use'
      if (this.retireSessions) await this.retireSessions(engine)
      return update?.run(this.shutdown.signal).catch(() => 'operation-failed' as const)
    }
    const before = this.settings.get(engine)
    if (kind === 'install' && before.managedInstallation) return 'already-installed'
    if (kind !== 'install' && !before.managedInstallation) return 'not-installed'

    if (kind === 'uninstall') {
      if (this.active.has(engine)) return 'engine-in-use'
      if (this.retireSessions) await this.retireSessions(engine)
      await this.installer.uninstall(
        engine,
        () => this.settings.setManagedInstallation(engine, undefined, false),
        before.managedInstallation
      )
      return
    }

    const installed = await this.installer.install(engine).catch(() => null)
    if (this.stopping) return 'operation-failed'
    if (!installed) return 'download-failed'
    const current = this.settings.get(engine)
    const select =
      !before.executableOverride &&
      !current.executableOverride &&
      current.enabled === before.enabled &&
      current.preferredSource === before.preferredSource
    if (select) await this.retireSessions?.(engine)
    await this.settings.setManagedInstallation(engine, installed, select)
    return
  }
}
