import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  configuredEngineExecutable,
  EngineOperationResponseSchema,
  EngineOperationsResponseSchema,
  type EngineManagedInstallation
} from '@cowoo/shared'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerProjectAndSettingsRoutes } from '../server/daemon-settings-routes.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { EngineInstaller } from './engine-installer.js'
import { EngineOperations } from './engine-operations.js'

let home: string
let settings: EngineSettingsStore
let operations: EngineOperations
const installer = {
  preview: vi.fn(async () => null),
  stop: vi.fn(async () => {}),
  install: vi.fn<() => Promise<EngineManagedInstallation>>(),
  uninstall: vi.fn(async (_engine: string, deactivate: () => void) => deactivate())
}

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cowoo-engine-operations-'))
  settings = new EngineSettingsStore(resolveCowooPaths(home))
  operations = new EngineOperations(installer, settings)
  installer.install.mockReset()
  installer.uninstall.mockClear()
})

afterEach(() => rm(home, { recursive: true, force: true }))

it('deduplicates background operations and retains their result after request retries', async () => {
  const staged = { executablePath: join(home, 'managed', 'codex.exe'), version: '1.2.3' }
  const job = Promise.withResolvers<EngineManagedInstallation>()
  installer.install.mockReturnValue(job.promise)
  const requestId = randomUUID()
  const notify = vi.fn()
  const accepted = operations.start('codex', 'install', notify, requestId)
  expect(accepted).toMatchObject({ id: requestId, status: 'running' })
  expect(operations.start('codex', 'install', notify)).toBe(accepted)
  expect(operations.start('codex', 'update', notify)).toBeNull()
  expect(operations.list()).toEqual([accepted])

  job.resolve(staged)
  await vi.waitFor(() => expect(operations.list()[0]?.status).toBe('succeeded'))
  expect(operations.start('codex', 'install', notify, requestId)).toEqual(operations.list()[0])
  expect(installer.install).toHaveBeenCalledOnce()
  expect(notify).toHaveBeenCalledOnce()
  expect(settings.get('codex').managedInstallation).toEqual(staged)
  expect(configuredEngineExecutable(settings.get('codex'))).toBe(staged.executablePath)
})

it('rejects updates and uninstalls while an engine is in use', async () => {
  const old = { executablePath: join(home, 'old', 'pi.js'), version: '1.0.0' }
  await settings.setManagedInstallation('pi', old, true)
  const release = operations.acquire('pi')
  const update = vi.fn(async () => undefined)
  operations.start('pi', 'update', () => undefined, undefined, { target: 'first', run: update })
  await vi.waitFor(() => expect(operations.list()[0]?.error).toBe('engine-in-use'))
  expect(update).not.toHaveBeenCalled()
  expect(settings.get('pi').managedInstallation).toEqual(old)

  operations.start('pi', 'uninstall', () => undefined)
  await vi.waitFor(() => expect(operations.list()[0]?.error).toBe('engine-in-use'))
  expect(installer.uninstall).not.toHaveBeenCalled()
  release()
  operations.start('pi', 'uninstall', () => undefined)
  await vi.waitFor(() => expect(operations.list()[0]?.status).toBe('succeeded'))
  expect(settings.get('pi').managedInstallation).toBeUndefined()
  expect(settings.get('pi').preferredSource).toBe('external')
})

it('preserves an executable override saved while installation is running', async () => {
  const job = Promise.withResolvers<EngineManagedInstallation>()
  installer.install.mockReturnValue(job.promise)
  operations.start('codex', 'install', () => undefined)
  await settings.update('codex', { executableOverride: 'my-codex' })
  job.resolve({ executablePath: join(home, 'managed', 'codex.exe'), version: '1.2.3' })
  await vi.waitFor(() => expect(operations.list()[0]?.status).toBe('succeeded'))
  expect(configuredEngineExecutable(settings.get('codex'))).toBe('my-codex')
  expect(settings.get('codex').managedInstallation?.version).toBe('1.2.3')
})

it('blocks new use and conflicting requests during an update, then cancels it on shutdown', async () => {
  const pending = Promise.withResolvers<void>()
  const notify = vi.fn()
  const update = {
    target: 'first',
    run: async (signal: AbortSignal) => {
      await pending.promise
      return signal.aborted ? ('operation-failed' as const) : undefined
    }
  }
  operations.start('codex', 'update', notify, undefined, update)
  expect(() => operations.acquire('codex')).toThrow('Wait for the engine update')
  expect(
    operations.start('codex', 'update', notify, undefined, { ...update, target: 'other' })
  ).toBeNull()
  const stopped = operations.stop()
  expect(operations.start('codex', 'update', notify, undefined, update)).toBeNull()
  pending.resolve()
  await stopped
  expect(operations.list()[0]?.status).toBe('failed')
  expect(notify).not.toHaveBeenCalled()
})

it('returns HTTP 202 before completion and reports the same operation after disconnect', async () => {
  const app = new Hono()
  const staged = { executablePath: join(home, 'managed', 'codex.exe'), version: '1.2.3' }
  const job = Promise.withResolvers<EngineManagedInstallation>()
  const realInstaller = new EngineInstaller(resolveCowooPaths(home))
  vi.spyOn(realInstaller, 'supports').mockReturnValue(true)
  const download = vi.spyOn(realInstaller, 'install').mockReturnValue(job.promise)
  registerProjectAndSettingsRoutes(
    app,
    {} as ProjectRepository,
    settings,
    undefined,
    realInstaller,
    new EngineOperations(realInstaller, settings)
  )
  const requester = new AbortController()
  const requestId = randomUUID()
  const res = await app.request('/api/settings/engines/codex/operations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'install', requestId }),
    signal: requester.signal
  })
  expect(res.status).toBe(202)
  expect(EngineOperationResponseSchema.parse(await res.json()).operation).toMatchObject({
    id: requestId,
    status: 'running'
  })
  requester.abort()
  job.resolve(staged)
  await vi.waitFor(async () => {
    const status = await app.request('/api/settings/engines/operations')
    const listed = EngineOperationsResponseSchema.parse(await status.json())
    expect(listed.operations).toMatchObject([{ id: requestId, status: 'succeeded' }])
  })
  expect(download).toHaveBeenCalledOnce()
  expect(settings.get('codex').managedInstallation).toEqual(staged)
})

it.each(['update', 'uninstall'] as const)('awaits process shutdown before %s', async (kind) => {
  const release = Promise.withResolvers<void>()
  const retire = vi.fn(() => release.promise)
  operations = new EngineOperations(installer, settings, retire)
  await settings.setManagedInstallation(
    'pi',
    { executablePath: join(home, 'pi'), version: '1.0.0' },
    true
  )
  const run = vi.fn(async () => undefined)
  operations.start(
    'pi',
    kind,
    () => {},
    undefined,
    kind === 'update' ? { target: 'next', run } : undefined
  )
  expect(retire).toHaveBeenCalledWith('pi')
  expect(run).not.toHaveBeenCalled()
  expect(installer.uninstall).not.toHaveBeenCalled()
  expect(() => operations.acquire('pi')).toThrow()
  release.resolve()
  await vi.waitFor(() => expect(operations.list()[0]?.status).toBe('succeeded'))
  expect(kind === 'update' ? run : installer.uninstall).toHaveBeenCalledOnce()
})
