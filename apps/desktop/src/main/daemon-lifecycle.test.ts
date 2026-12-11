import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DaemonSupervisor } from './daemon-lifecycle.js'

const fixture = vi.hoisted(() => ({
  spawn: vi.fn(),
  runtimePid: null as number | null,
  runtimeVersion: '0.14.1'
}))

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '0.14.1' } }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: fixture.spawn
}))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: () => true,
  readFileSync: () =>
    JSON.stringify({
      pid: fixture.runtimePid,
      host: '127.0.0.1',
      port: 9924,
      token: 'fixture-daemon-token',
      startedAt: 1,
      appVersion: fixture.runtimeVersion
    })
}))

function spawnOwnedChild(pid: number, exitCode: number) {
  const child = Object.assign(new EventEmitter(), {
    pid,
    connected: true,
    exitCode: null as number | null,
    signalCode: null,
    disconnect: vi.fn(() => {
      fixture.runtimePid = null
      child.exitCode = exitCode
      child.emit('exit', exitCode, null)
    })
  })
  fixture.spawn.mockImplementationOnce(() => {
    fixture.runtimePid = pid
    return child
  })
  return child
}

beforeEach(() => {
  fixture.spawn.mockReset()
  fixture.runtimePid = null
  fixture.runtimeVersion = '0.14.1'
  vi.stubEnv('COWOO_DAEMON_ENTRY', 'fixture-daemon.js')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('blocks an install retry until an owned daemon has exited cleanly', async () => {
  const supervisor = new DaemonSupervisor()
  spawnOwnedChild(5521, 1)
  await supervisor.ensureRunning()
  expect(await supervisor.stopOwnedWindowsDaemon()).toBe('forced')

  supervisor.resumeAfterWindowsShutdown()
  expect(await supervisor.stopOwnedWindowsDaemon()).toBe('forced')
  expect(fixture.spawn).toHaveBeenCalledOnce()

  supervisor.resumeAfterWindowsShutdown()
  spawnOwnedChild(5522, 0)
  await supervisor.ensureRunning()
  expect(await supervisor.stopOwnedWindowsDaemon()).toBe('stopped')

  supervisor.resumeAfterWindowsShutdown()
  expect(await supervisor.stopOwnedWindowsDaemon()).toBe('stopped')
})

it('does not stop an attached daemon or let update proceed', async () => {
  const supervisor = new DaemonSupervisor()
  fixture.runtimePid = 5523
  await supervisor.ensureRunning()
  expect(await supervisor.stopOwnedWindowsDaemon()).toBe('attached')
  expect(fixture.spawn).not.toHaveBeenCalled()
})

it('replaces a healthy daemon left by another app version', async () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  // Attach check sees the stale daemon, its shutdown poll sees it gone, then the new one answers.
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValue({ ok: true })
  )
  const supervisor = new DaemonSupervisor()
  fixture.runtimePid = 5524
  fixture.runtimeVersion = '0.13.2'
  spawnOwnedChild(5526, 0)

  expect((await supervisor.ensureRunning()).pid).toBe(5526)
  expect(kill).toHaveBeenCalledWith(5524, 'SIGTERM')
  expect(fixture.spawn).toHaveBeenCalledOnce()
  kill.mockRestore()
})
