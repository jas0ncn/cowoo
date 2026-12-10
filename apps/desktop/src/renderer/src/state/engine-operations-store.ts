import {
  EngineInstallPreviewResponseSchema,
  EngineOperationResponseSchema,
  EngineOperationsResponseSchema,
  type DaemonRuntimeInfo,
  type EngineInstallPreview,
  type EngineKind,
  type EngineOperation,
  type EngineOperationKind
} from '@cowoo/shared'
import { create } from 'zustand'
import { daemonFetch } from '@/lib/daemon-client'
import { useEngineSettingsStore } from './engine-settings-store'

type PerEngine<T> = Partial<Record<EngineKind, T>>

interface EngineOperationsState {
  operations: PerEngine<EngineOperation>
  pending: PerEngine<EngineOperationKind>
  requestFailures: PerEngine<EngineOperationKind>
  start(
    daemon: DaemonRuntimeInfo,
    engine: EngineKind,
    kind: EngineOperationKind,
    updateTarget?: string
  ): Promise<void>
  refresh(daemon: DaemonRuntimeInfo, signal?: AbortSignal): Promise<void>
}

function engineOperationPath(engine: EngineKind, action: 'install-preview' | 'operations') {
  return `/api/settings/engines/${encodeURIComponent(engine)}/${action}`
}

function sameOperation(a?: EngineOperation, b?: EngineOperation): boolean {
  return a?.id === b?.id && a?.status === b?.status && a?.error === b?.error
}

function needsEngineRefresh(operation?: EngineOperation): boolean {
  return (
    operation?.status === 'succeeded' ||
    (operation?.kind === 'update' && operation.status === 'failed')
  )
}

export async function fetchEngineInstallPreview(
  daemon: DaemonRuntimeInfo,
  engine: EngineKind,
  signal: AbortSignal
): Promise<EngineInstallPreview> {
  const result = await daemonFetch<unknown>(
    daemon,
    engineOperationPath(engine, 'install-preview'),
    {
      signal
    }
  )
  return EngineInstallPreviewResponseSchema.parse(result).preview
}

export const useEngineOperationsStore = create<EngineOperationsState>((set, get) => ({
  operations: {},
  pending: {},
  requestFailures: {},

  async start(daemon, engine, kind, updateTarget) {
    const before = get().operations[engine]
    if (get().pending[engine] || before?.status === 'running') return
    set((state) => ({
      pending: { ...state.pending, [engine]: kind },
      requestFailures: { ...state.requestFailures, [engine]: undefined }
    }))
    try {
      const result = await daemonFetch<unknown>(daemon, engineOperationPath(engine, 'operations'), {
        method: 'POST',
        body: JSON.stringify({ kind, requestId: globalThis.crypto.randomUUID(), updateTarget })
      })
      const { operation } = EngineOperationResponseSchema.parse(result)
      set((state) => {
        const current = state.operations[engine]
        if (!sameOperation(current, before)) return state
        return { operations: { ...state.operations, [engine]: operation } }
      })
      if (needsEngineRefresh(operation))
        await useEngineSettingsStore
          .getState()
          .loadFromDaemon(daemon)
          .catch(() => undefined)
    } catch {
      // The daemon may have accepted the request before the connection failed.
      await get()
        .refresh(daemon)
        .catch(() => undefined)
      set((state) =>
        !sameOperation(state.operations[engine], before)
          ? state
          : { requestFailures: { ...state.requestFailures, [engine]: kind } }
      )
    } finally {
      set((state) => ({ pending: { ...state.pending, [engine]: undefined } }))
    }
  },

  async refresh(daemon, signal) {
    const observed = get().operations
    const result = await daemonFetch<unknown>(daemon, '/api/settings/engines/operations', {
      signal
    })
    if (signal?.aborted) return
    const { operations } = EngineOperationsResponseSchema.parse(result)
    const previous = get().operations
    set((state) => {
      const next = Object.fromEntries(
        operations.map((operation) => {
          const current = state.operations[operation.engine]
          return [
            operation.engine,
            current && sameOperation(current, operation) ? current : operation
          ]
        })
      )
      const requestFailures = { ...state.requestFailures }
      for (const [key, current] of Object.entries(state.operations)) {
        const engine = key as EngineKind
        // Keep operations learned after this poll began.
        if (current && !sameOperation(current, observed[engine])) next[engine] = current
      }
      for (const operation of operations) {
        if (observed[operation.engine]?.id !== operation.id || operation.status === 'running') {
          delete requestFailures[operation.engine]
        }
      }
      return { operations: next, requestFailures }
    })
    const completed = Object.values(get().operations).some(
      (operation) =>
        operation &&
        needsEngineRefresh(operation) &&
        !sameOperation(previous[operation.engine], operation)
    )
    if (completed) await useEngineSettingsStore.getState().loadFromDaemon(daemon)
  }
}))
