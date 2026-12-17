import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronUpdater, { type UpdateInfo } from 'electron-updater'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppUpdaterController } from './app-updater.js'
import { configureWindowsUpdater } from './windows-update-signature.js'

vi.mock('electron', () => ({ app: { isPackaged: true, getVersion: () => '0.10.0' } }))
vi.mock('./windows-update-signature.js', () => ({ configureWindowsUpdater: vi.fn(() => null) }))
vi.mock('electron-updater', async () => {
  const { EventEmitter } = await import('node:events')
  const autoUpdater = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn(),
    setFeedURL: vi.fn()
  })
  class Provider {
    readonly runtimeOptions: unknown
    constructor(runtimeOptions?: unknown) {
      this.runtimeOptions = runtimeOptions
    }
  }
  return { default: { autoUpdater, Provider }, Provider }
})

const updater = electronUpdater.autoUpdater
const check = vi.mocked(updater.checkForUpdates)
const download = vi.mocked(updater.downloadUpdate)
const updateInfo: UpdateInfo = {
  version: '0.11.0',
  releaseNotes: '### Changes\n\n- Improved updates.',
  files: [],
  path: 'Cowoo.zip',
  sha512: '',
  releaseDate: '2026-12-04T00:00:00Z'
}
let directory: string
let controller: AppUpdaterController
let onBeforeInstall: () => void | Promise<void>

function startController() {
  controller = new AppUpdaterController({
    settingsFile: join(directory, 'update-settings.json'),
    onStateChange: vi.fn(),
    onBeforeInstall
  })
  controller.start()
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cowoo-updates-'))
  onBeforeInstall = vi.fn()
  check.mockImplementation(async () => {
    updater.emit('update-available', updateInfo)
    return null
  })
  download.mockImplementation(async () => {
    updater.emit('update-downloaded', { ...updateInfo, downloadedFile: 'Cowoo.zip' })
    return []
  })
  startController()
})

afterEach(() => {
  controller.stop()
  updater.removeAllListeners()
  vi.resetAllMocks()
  rmSync(directory, { recursive: true, force: true })
})

it('shows release notes on manual check and waits for approval before downloading', async () => {
  expect(controller.getState().autoUpdate).toBe(true)
  controller.setAutoUpdate(false)
  controller.stop()
  updater.removeAllListeners()
  startController()
  expect(controller.getState().autoUpdate).toBe(false)
  await controller.checkForUpdates()
  expect(controller.getState()).toMatchObject({ phase: 'available', showUpdatePrompt: false })
  await controller.downloadUpdate()
  expect(download).not.toHaveBeenCalled()

  await controller.checkForUpdates(true)
  expect(controller.getState()).toMatchObject({
    showUpdatePrompt: true,
    releaseNotes: updateInfo.releaseNotes
  })
  controller.dismissUpdatePrompt()
  expect(controller.getState().showUpdatePrompt).toBe(false)
  expect(download).not.toHaveBeenCalled()

  await controller.checkForUpdates(true)
  await controller.downloadUpdate()
  expect(download).toHaveBeenCalledOnce()
  expect(updater.autoInstallOnAppQuit).toBe(false)
  expect(controller.getState()).toMatchObject({ phase: 'downloaded', showUpdatePrompt: false })
  await controller.quitAndInstall()
  expect(onBeforeInstall).toHaveBeenCalledOnce()
  expect(updater.quitAndInstall).toHaveBeenCalledOnce()
})

it('shows the prompt when a manual check joins a background check', async () => {
  controller.setAutoUpdate(false)
  let finish!: () => void
  check.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    updater.emit('update-available', updateInfo)
    return null
  })
  const backgroundCheck = controller.checkForUpdates()
  await controller.checkForUpdates(true)
  finish()
  await backgroundCheck
  expect(controller.getState().showUpdatePrompt).toBe(true)
  expect(check).toHaveBeenCalledOnce()
})

it('downloads by default and stages installation on quit without opening a prompt', async () => {
  expect(controller.getState().autoUpdate).toBe(true)
  await controller.checkForUpdates()
  expect(download).toHaveBeenCalledOnce()
  expect(updater.autoInstallOnAppQuit).toBe(true)
  expect(controller.getState()).toMatchObject({ phase: 'downloaded', showUpdatePrompt: false })
})

it('disables installation on quit after an automatic download finishes', async () => {
  await controller.checkForUpdates()
  expect(updater.autoInstallOnAppQuit).toBe(true)
  controller.setAutoUpdate(false)
  expect(updater.autoInstallOnAppQuit).toBe(false)
})

it('waits for verification of a cached Windows installer before installing on quit', async () => {
  controller.stop()
  updater.removeAllListeners()
  let finish!: (result: string | null) => void
  const verify = vi.fn(() => new Promise<string | null>((resolve) => (finish = resolve)))
  vi.mocked(configureWindowsUpdater).mockReturnValueOnce(verify)
  startController()
  await controller.checkForUpdates()

  expect(verify).toHaveBeenCalledWith('Cowoo.zip')
  expect(updater.autoInstallOnAppQuit).toBe(false)
  await controller.installOnQuit()
  expect(updater.quitAndInstall).not.toHaveBeenCalled()

  finish(null)
  await vi.waitFor(() => expect(controller.getState().phase).toBe('downloaded'))
  await controller.installOnQuit()
  expect(updater.quitAndInstall).toHaveBeenCalledWith(true, false)
})

it('rejects a cached Windows installer with an invalid signature', async () => {
  controller.stop()
  updater.removeAllListeners()
  vi.mocked(configureWindowsUpdater).mockReturnValueOnce(async () => 'Invalid signature.')
  startController()
  await controller.checkForUpdates()
  await vi.waitFor(() => expect(controller.getState().phase).toBe('error'))

  await controller.installOnQuit()
  await controller.quitAndInstall()
  expect(updater.quitAndInstall).not.toHaveBeenCalled()
})

it('waits for the owned daemon and coalesces update requests', async () => {
  controller.stop()
  updater.removeAllListeners()
  const stopped = Promise.withResolvers<void>()
  onBeforeInstall = vi.fn(() => stopped.promise)
  vi.mocked(configureWindowsUpdater).mockReturnValueOnce(async () => null)
  startController()
  await controller.checkForUpdates()
  await vi.waitFor(() => expect(controller.getState().phase).toBe('downloaded'))

  const manual = controller.quitAndInstall()
  const quit = controller.installOnQuit()
  expect(onBeforeInstall).toHaveBeenCalledOnce()
  expect(updater.quitAndInstall).not.toHaveBeenCalled()

  stopped.resolve()
  await Promise.all([manual, quit])
  expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(false, true)
})

it('leaves a verified installer unapplied when daemon shutdown fails', async () => {
  controller.stop()
  updater.removeAllListeners()
  onBeforeInstall = vi.fn(async () => {
    throw new Error('The background service is still running.')
  })
  vi.mocked(configureWindowsUpdater).mockReturnValueOnce(async () => null)
  startController()
  await controller.checkForUpdates()
  await vi.waitFor(() => expect(controller.getState().phase).toBe('downloaded'))

  await controller.quitAndInstall()

  expect(updater.quitAndInstall).not.toHaveBeenCalled()
  expect(controller.getState()).toMatchObject({
    phase: 'error',
    errorMessage: 'The background service is still running.'
  })
})
