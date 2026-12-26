import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import { registerScreenSnapIpc } from './register-screen-snap-ipc.js'
import { readScreenSnapSettings, recordScreenSnapUse } from './screen-snap-settings-store.js'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn(), on: vi.fn() } }))

it('writes the first activation once and tolerates an unavailable directory', () => {
  const folder = mkdtempSync(join(tmpdir(), 'cowoo-screen-use-'))
  try {
    const file = join(folder, 'settings.json')
    const initial = readScreenSnapSettings(file)
    expect(recordScreenSnapUse(file, initial, 'idle')).toBe(initial)
    expect(existsSync(file)).toBe(false)
    const active = recordScreenSnapUse(file, initial, 'picking')
    expect(active).toEqual({ ...initial, introSeen: true, everUsed: true })
    expect(readScreenSnapSettings(file)).toEqual(active)
    rmSync(file)
    expect(recordScreenSnapUse(file, active, 'locked')).toBe(active)
    expect(existsSync(file)).toBe(false)
    expect(
      recordScreenSnapUse(join(folder, 'missing', 'settings.json'), initial, 'picking')
    ).toEqual(active)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

const windowStub = () => ({ isDestroyed: () => false, webContents: { mainFrame: {} } })

it('allows main to start an idle picker only, preserving panel repick and rejecting foreign frames', () => {
  const main = windowStub()
  const panel = windowStub()
  const pick = vi.fn()
  const close = vi.fn()
  let mode = 'idle'
  registerScreenSnapIpc({
    controller: { getState: () => ({ mode }), pick },
    guide: { close },
    windows: { panel },
    mainWindow: () => main,
    settings: {}
  } as unknown as Parameters<typeof registerScreenSnapIpc>[0])
  const handler = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([name]) => name === 'cowoo:screen-snap-pick')![1]
  const invoke = (win: typeof main) =>
    handler({ senderFrame: win.webContents.mainFrame } as IpcMainInvokeEvent)
  expect(() => invoke(windowStub())).toThrow('Invalid screen window request')
  invoke(main)
  expect(close).toHaveBeenCalledWith(false)
  expect(pick).toHaveBeenCalledWith(false, false)
  expect(close.mock.invocationCallOrder[0]).toBeLessThan(pick.mock.invocationCallOrder[0]!)
  for (mode of ['picking', 'locked', 'chatting', 'repicking']) invoke(main)
  expect(pick).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(1)
  invoke(panel)
  expect(pick).toHaveBeenLastCalledWith()
})

it('opens Full Disk Access from the main window and restricts app dragging to the guide', () => {
  const main = windowStub()
  const guide = windowStub()
  const openGuide = vi.fn()
  const drag = vi.fn()
  vi.mocked(ipcMain.handle).mockClear()
  vi.mocked(ipcMain.on).mockClear()
  registerScreenSnapIpc({
    guide: { window: guide, drag },
    windows: {},
    mainWindow: () => main,
    settings: {},
    openGuide
  } as unknown as Parameters<typeof registerScreenSnapIpc>[0])
  const open = vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([name]) => name === 'cowoo:tcc-guide-open')![1]
  const startDrag = vi
    .mocked(ipcMain.on)
    .mock.calls.find(([name]) => name === 'cowoo:tcc-guide-start-drag')![1]
  const mainEvent = { senderFrame: main.webContents.mainFrame }
  open(mainEvent as IpcMainInvokeEvent, { kind: 'full-disk-access' })
  expect(openGuide).toHaveBeenCalledWith('full-disk-access', false)
  startDrag(mainEvent as Electron.IpcMainEvent)
  expect(drag).not.toHaveBeenCalled()
  startDrag({ senderFrame: guide.webContents.mainFrame } as Electron.IpcMainEvent)
  expect(drag).toHaveBeenCalledOnce()
})
