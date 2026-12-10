import type { DaemonRuntimeInfo, EngineOperation } from '@cowoo/shared'
import { beforeEach, expect, it, vi } from 'vitest'

const { fetchDaemon, loadSettings } = vi.hoisted(() => ({
  fetchDaemon: vi.fn(),
  loadSettings: vi.fn()
}))
vi.mock('@/lib/daemon-client', () => ({ daemonFetch: fetchDaemon }))
vi.mock('./engine-settings-store', () => ({
  useEngineSettingsStore: { getState: () => ({ loadFromDaemon: loadSettings }) }
}))

import { fetchEngineInstallPreview, useEngineOperationsStore } from './engine-operations-store'

const daemon = {} as DaemonRuntimeInfo
const operation: EngineOperation = {
  id: 'd134e83d-f2b8-4b7a-8371-402fcdad0a20',
  engine: 'codex',
  kind: 'install',
  status: 'running'
}

beforeEach(() => {
  useEngineOperationsStore.setState({ operations: {}, pending: {}, requestFailures: {} })
  fetchDaemon.mockReset()
  loadSettings.mockReset()
})

it('loads the install preview without requesting installation', async () => {
  const preview = {
    source: 'npm',
    packageName: '@openai/codex',
    installDirectory: '/home/user/.cowoo/engines/codex',
    requiresSignIn: true,
    selectsManaged: true
  }
  const signal = new AbortController().signal
  fetchDaemon.mockResolvedValue({ preview })

  expect(await fetchEngineInstallPreview(daemon, 'codex', signal)).toEqual(preview)
  expect(fetchDaemon.mock.calls).toEqual([
    [daemon, '/api/settings/engines/codex/install-preview', { signal }]
  ])
})

it('does not submit another request while an installation is pending or running', async () => {
  const response = Promise.withResolvers<{ operation: EngineOperation }>()
  fetchDaemon.mockReturnValue(response.promise)
  const { start } = useEngineOperationsStore.getState()

  const first = start(daemon, 'codex', 'install')
  await start(daemon, 'codex', 'install')
  response.resolve({ operation })
  await first
  await start(daemon, 'codex', 'install')

  expect(fetchDaemon).toHaveBeenCalledTimes(1)
  expect(JSON.parse(fetchDaemon.mock.calls[0]?.[2].body)).toEqual({
    kind: 'install',
    requestId: expect.any(String)
  })
  expect(useEngineOperationsStore.getState().operations.codex).toEqual(operation)
})

it('restores a completed operation from the daemon and refreshes engine settings once', async () => {
  const completed = { ...operation, status: 'succeeded' }
  fetchDaemon.mockResolvedValue({ operations: [completed] })
  const { refresh } = useEngineOperationsStore.getState()

  await refresh(daemon)
  await refresh(daemon)

  expect(useEngineOperationsStore.getState().operations.codex).toEqual(completed)
  expect(loadSettings.mock.calls).toEqual([[daemon]])
})

it('recovers a daemon operation when the initiating response is lost', async () => {
  fetchDaemon.mockRejectedValueOnce(new Error('Connection closed'))
  fetchDaemon.mockResolvedValueOnce({ operations: [operation] })

  await useEngineOperationsStore.getState().start(daemon, 'codex', 'install')

  const state = useEngineOperationsStore.getState()
  expect(state.operations.codex).toEqual(operation)
  expect(state.pending.codex).toBeUndefined()
  expect(state.requestFailures.codex).toBeUndefined()
})

it('keeps an accepted operation when an earlier status read returns no operations', async () => {
  const response = Promise.withResolvers<{ operations: EngineOperation[] }>()
  fetchDaemon.mockReturnValueOnce(response.promise)
  fetchDaemon.mockResolvedValueOnce({ operation })
  const { refresh, start } = useEngineOperationsStore.getState()

  const poll = refresh(daemon)
  await start(daemon, 'codex', 'install')
  response.resolve({ operations: [] })
  await poll

  expect(useEngineOperationsStore.getState().operations.codex).toEqual(operation)
})

it('submits the exact update target and refreshes the selected executable after a failed update', async () => {
  const target = 'a'.repeat(64)
  fetchDaemon.mockResolvedValue({
    operation: { ...operation, kind: 'update', status: 'failed', error: 'version-unchanged' }
  })

  await useEngineOperationsStore.getState().start(daemon, 'codex', 'update', target)

  expect(JSON.parse(fetchDaemon.mock.calls[0]?.[2].body)).toEqual({
    kind: 'update',
    requestId: expect.any(String),
    updateTarget: target
  })
  expect(useEngineOperationsStore.getState().operations.codex?.error).toBe('version-unchanged')
  expect(loadSettings).toHaveBeenCalledWith(daemon)
})
