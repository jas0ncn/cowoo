import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron'
import { join } from 'node:path'
import { windowCloseShortcut } from '../menu/close-tab-shortcut.js'
import { joinSnapSpaces } from './screen-snap-space.js'

export function createAuxiliaryWindow(
  route: 'screen-snap-overlay' | 'screen-snap-panel' | 'tcc-guide',
  options: BrowserWindowConstructorOptions
) {
  const win = new BrowserWindow({
    type: 'panel',
    show: false,
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    minimizable: false,
    maximizable: false,
    acceptFirstMouse: true,
    backgroundColor: '#00000000',
    ...options,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  if (route !== 'screen-snap-overlay') windowCloseShortcut.attach(win)
  if (route === 'tcc-guide') joinSnapSpaces(win)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-frame-navigate', (event) => event.preventDefault())
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  const routeUrl = devUrl ? new URL(devUrl) : undefined
  routeUrl?.searchParams.set('window', route)
  const loaded = (
    routeUrl
      ? win.loadURL(routeUrl.href)
      : win.loadFile(join(__dirname, '../renderer/index.html'), { query: { window: route } })
  ).catch(() => {
    if (!win.isDestroyed()) win.destroy()
  })
  return { win, loaded }
}

export function broadcastToDesktopWindows(channel: string, value?: unknown) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, value)
  }
}
