import { userInfo } from 'node:os'
import { join } from 'node:path'
import { writeDiagnosticLog, diagnosticErrorCode, UiLanguageSchema } from '@cowoo/shared'
import { WindowsPrivateDataError } from '@cowoo/shared/windows-private-data'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  powerMonitor,
  powerSaveBlocker,
  screen,
  shell
} from 'electron'
import { BrowserPolicyController } from './browser/browser-policy-controller.js'
import { BrowserViewManager } from './browser/browser-view-manager.js'
import {
  attachWebAuthnSessionHandlers,
  configureBrowserWebAuthn
} from './browser/browser-webauthn.js'
import { registerBrowserIpc } from './browser/register-browser-ipc.js'
import { configureWindowsDesktopData, DaemonSupervisor } from './daemon-lifecycle.js'
import { createDesktopQuitHandler } from './desktop-quit.js'
import { registerDaemonLogExport } from './daemon-log-export.js'
import { registerFileManagerIpc } from './file-manager-ipc.js'
import { registerHtmlBrowserIpc } from './html-browser-ipc.js'
import { setMainUiLanguage, translateMain } from './i18n/main-i18n.js'
import { inspectLocalFiles } from './inspect-local-files.js'
import { windowCloseShortcut } from './menu/close-tab-shortcut.js'
import { registerAppMenu } from './menu/register-app-menu.js'
import { registerNotificationIpc } from './notifications/register-notification-ipc.js'
import { registerPdfAssetProtocol, registerPdfAssetScheme } from './pdf-asset-protocol.js'
import { registerStayAwakeIpc, StayAwakeController } from './stay-awake-controller.js'
import { registerTelegramBindIpc } from './telegram-bind-ipc.js'
import { AppUpdaterController } from './updater/app-updater.js'
import { registerReleaseNotesIpc } from './updater/register-release-notes-ipc.js'
import { ReleaseNotesController } from './updater/release-notes-controller.js'
import { UsageStatistics } from './usage-statistics.js'

import { bootstrapScreenSnap } from './screen-snap/screen-snap-bootstrap.js'
import { broadcastToDesktopWindows } from './screen-snap/auxiliary-window.js'

declare const COWOO_APTABASE_APP_KEY: string

const TITLEBAR_HEIGHT = 38
const TRAFFIC_LIGHT_X = 14
const TRAFFIC_LIGHT_RADIUS = 6

async function exitForWindowsDataError(error: unknown): Promise<void> {
  writeDiagnosticLog(console.error, 'desktop', 'windows_data_unavailable', {
    code: diagnosticErrorCode(error)
  })
  await setMainUiLanguage('system').catch(() => {})
  dialog.showErrorBox(
    translateMain('app.name', 'Cowoo'),
    translateMain(
      'app.windowsDataUnavailable',
      'Cowoo needs a private folder it can write to. Check that the data folder selected during setup is available and writable. If you set COWOO_HOME, choose a folder only your account and system administrators can access.'
    )
  )
  app.exit(1)
}

app.setName(app.isPackaged ? 'Cowoo' : 'Cowoo Dev')
try {
  configureWindowsDesktopData()
} catch (error) {
  await exitForWindowsDataError(error)
}
configureBrowserWebAuthn()
registerPdfAssetScheme()

const supervisor = new DaemonSupervisor()
const startupAt = performance.now()
const usageStatistics = new UsageStatistics(
  COWOO_APTABASE_APP_KEY,
  join(app.getPath('userData'), 'usage-statistics.json'),
  {
    appVersion: app.getVersion(),
    osName: process.platform,
    osVersion: process.getSystemVersion().split('.')[0]!,
    isDebug: !app.isPackaged
  }
)

let mainWindow: BrowserWindow | null = null
const { attachMainWindow: attachSnapMainWindow, notifyShortcutConflict } = bootstrapScreenSnap(
  () => mainWindow,
  () => mainWindow ?? createMainWindow()
)
registerDaemonLogExport(() => mainWindow)
registerFileManagerIpc(() => mainWindow, supervisor)
registerHtmlBrowserIpc(() => mainWindow)
registerTelegramBindIpc(() => mainWindow)
registerNotificationIpc(() => mainWindow)

const stayAwake = new StayAwakeController(powerSaveBlocker, {
  settingsFile: join(app.getPath('userData'), 'stay-awake-settings.json')
})
registerStayAwakeIpc(stayAwake, () => mainWindow)

const browserViewManager = new BrowserViewManager(() => mainWindow, {
  onCloseActiveTab: () => windowCloseShortcut.onInput(mainWindow)
})
const browserPolicyController = new BrowserPolicyController(() => mainWindow)

function sendToMainWindow(channel: string, payload?: unknown): void {
  const target = mainWindow
  if (target && !target.isDestroyed()) {
    target.webContents.send(channel, payload)
  }
}

const quitHandler = createDesktopQuitHandler(
  supervisor,
  (): Promise<void> => updater.installOnQuit(),
  createMainWindow
)
const updater = new AppUpdaterController({
  settingsFile: join(app.getPath('userData'), 'update-settings.json'),
  onStateChange: (state) => broadcastToDesktopWindows('cowoo:update-state', state),
  onBeforeInstall: quitHandler.beforeInstall,
  onInstallFailure: quitHandler.onInstallFailure
})
const releaseNotes = new ReleaseNotesController({
  stateFile: join(app.getPath('userData'), 'update-state.json')
})
registerReleaseNotesIpc(releaseNotes, () => mainWindow)

function applyAppMenu(): void {
  registerAppMenu({
    onOpenAbout: () => sendToMainWindow('cowoo:open-settings', 'about'),
    onOpenSettings: () => sendToMainWindow('cowoo:open-settings'),
    onToggleSidebar: () => sendToMainWindow('cowoo:toggle-sidebar'),
    onCloseActiveTab: windowCloseShortcut.onMenu,
    onCheckForUpdates: () => {
      sendToMainWindow('cowoo:open-settings', 'about')
      void updater.checkForUpdates(true)
    }
  })
}

function createMainWindow(): BrowserWindow {
  const isDark = nativeTheme.shouldUseDarkColors
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  const win = new BrowserWindow({
    width: Math.min(1720, Math.round(width * 0.96)),
    height: Math.min(1080, Math.round(height * 0.94)),
    center: true,
    minWidth: Math.min(900, width),
    minHeight: Math.min(600, height),
    title: 'Cowoo',
    ...(process.platform !== 'darwin' && {
      icon: join(
        app.getAppPath(),
        'resources/icons',
        process.platform === 'win32' ? 'cowoo.ico' : 'linux/512x512.png'
      )
    }),
    show: false,
    acceptFirstMouse: true,
    autoHideMenuBar: true,
    backgroundColor: isDark ? '#0e0f14' : '#ffffff',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : undefined,
    ...(process.platform === 'linux' ? { frame: false } : {}),
    ...(process.platform === 'darwin'
      ? {
          backgroundColor: '#00000000',
          vibrancy: 'sidebar',
          trafficLightPosition: {
            x: TRAFFIC_LIGHT_X,
            y: Math.round(TITLEBAR_HEIGHT / 2 - TRAFFIC_LIGHT_RADIUS)
          }
        }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged
    }
  })

  if (process.platform === 'darwin') {
    const syncFullScreen = () => {
      win.webContents.send('cowoo:mac-full-screen', win.isFullScreen())
    }
    win.on('enter-full-screen', syncFullScreen)
    win.on('leave-full-screen', syncFullScreen)
    win.webContents.on('did-finish-load', syncFullScreen)
  }

  win.once('ready-to-show', () => {
    win.show()
    usageStatistics.markReady(performance.now() - startupAt)
  })

  win.on('closed', () => {
    if (mainWindow === win) {
      browserViewManager.dispose()
      mainWindow = null
    }
  })

  windowCloseShortcut.attach(win)
  win.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    writeDiagnosticLog(console.error, 'desktop', 'workspace_renderer_exited', { reason, exitCode })
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL()
    if (url !== current) event.preventDefault()
  })
  win.webContents.on('will-frame-navigate', (details) => {
    if (
      !details.isMainFrame &&
      details.url !== 'about:srcdoc' &&
      !details.url.startsWith('about:srcdoc#')
    ) {
      details.preventDefault()
    }
  })
  const loadWorkspace = process.env['ELECTRON_RENDERER_URL']
    ? win.loadURL(process.env['ELECTRON_RENDERER_URL'])
    : win.loadFile(join(__dirname, '../renderer/index.html'))
  void loadWorkspace.catch((error: unknown) => {
    if (!win.isDestroyed()) {
      writeDiagnosticLog(console.error, 'desktop', 'workspace_load_failed', {
        code: diagnosticErrorCode(error)
      })
    }
  })

  mainWindow = win
  attachSnapMainWindow(win)
  return win
}

ipcMain.handle('cowoo:get-usage-settings', (event) => {
  if (mainWindow && event.senderFrame === mainWindow.webContents.mainFrame)
    return usageStatistics.getSettings()
  return { available: false, enabled: false }
})

ipcMain.handle('cowoo:set-usage-enabled', (event, enabled: unknown) => {
  if (
    !mainWindow ||
    event.senderFrame !== mainWindow.webContents.mainFrame ||
    typeof enabled !== 'boolean'
  ) {
    throw new Error('Invalid usage settings request')
  }
  return usageStatistics.setEnabled(enabled)
})

ipcMain.on('cowoo:record-usage', (event, input: unknown) => {
  if (mainWindow && event.senderFrame === mainWindow.webContents.mainFrame)
    usageStatistics.record(input)
})

ipcMain.handle('cowoo:get-user-home-directory', (event) => {
  if (
    process.platform !== 'darwin' ||
    !mainWindow ||
    event.senderFrame !== mainWindow.webContents.mainFrame
  )
    return null
  return userInfo().homedir
})

ipcMain.handle('cowoo:get-daemon-connection', async () => supervisor.ensureRunning())

ipcMain.handle(
  'cowoo:pick-folders',
  async (_event, options?: { multiple?: boolean; defaultPath?: string }) => {
    const properties: Array<'openDirectory' | 'multiSelections'> =
      options?.multiple === false ? ['openDirectory'] : ['openDirectory', 'multiSelections']
    const defaultPath =
      typeof options?.defaultPath === 'string' && options.defaultPath.trim()
        ? options.defaultPath
        : undefined
    const result = await dialog.showOpenDialog({
      properties,
      ...(defaultPath ? { defaultPath } : {})
    })
    return result.canceled ? [] : result.filePaths
  }
)

ipcMain.handle('cowoo:set-language', async (event, rawLanguage: unknown) => {
  const parsed = UiLanguageSchema.safeParse(rawLanguage)
  if (!parsed.success) {
    return 'en'
  }
  const activeLocale = await setMainUiLanguage(parsed.data)
  if (event.sender === mainWindow?.webContents) notifyShortcutConflict()
  applyAppMenu()
  broadcastToDesktopWindows('cowoo:language-changed', activeLocale)
  return activeLocale
})

ipcMain.handle('cowoo:get-update-state', () => updater.getState())

ipcMain.handle('cowoo:check-for-updates', () => updater.checkForUpdates(true))
ipcMain.handle('cowoo:set-auto-update', (_event, enabled: unknown) => {
  if (typeof enabled === 'boolean') updater.setAutoUpdate(enabled)
})
ipcMain.handle('cowoo:dismiss-update-prompt', () => updater.dismissUpdatePrompt())
ipcMain.handle('cowoo:download-update', () => updater.downloadUpdate())

ipcMain.handle('cowoo:install-update', () => updater.quitAndInstall())

ipcMain.handle('cowoo:download-image', (event, rawUrl: unknown) => {
  if (typeof rawUrl !== 'string' || !['https:', 'http:'].includes(new URL(rawUrl).protocol))
    throw new Error('Invalid image URL')
  event.sender.downloadURL(rawUrl)
})

ipcMain.handle('cowoo:open-external-url', async (_event, rawUrl: unknown) => {
  if (typeof rawUrl !== 'string') return
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      await shell.openExternal(parsed.toString())
    }
  } catch {
    return
  }
})

ipcMain.handle('cowoo:inspect-local-files', (event, paths: unknown) => {
  if (event.senderFrame !== mainWindow?.webContents.mainFrame) return []
  return inspectLocalFiles(paths)
})

registerBrowserIpc(browserViewManager, browserPolicyController)

void app.whenReady().then(async () => {
  registerPdfAssetProtocol()
  applyAppMenu()
  const browserSession = browserViewManager.getSession()
  browserPolicyController.attach(browserSession)
  attachWebAuthnSessionHandlers(browserSession, () => mainWindow)
  try {
    await supervisor.ensureRunning()
  } catch (error) {
    if (error instanceof WindowsPrivateDataError) {
      await exitForWindowsDataError(error)
      return
    }
    writeDiagnosticLog(console.error, 'desktop', 'daemon_boot_failed', {
      code: diagnosticErrorCode(error)
    })
  }

  // A shortcut conflict notification can open Settings while the daemon starts.
  if (!mainWindow) createMainWindow()
  updater.start()
  stayAwake.attachPowerMonitor(powerMonitor, () => broadcastToDesktopWindows('cowoo:system-resume'))

  app.on('activate', () => {
    if (!mainWindow) {
      createMainWindow()
    }
  })
})

app.on('before-quit', (event) => {
  if (quitHandler.waitForWindowsQuit(event)) return
  usageStatistics.cancelPending()
  browserViewManager.dispose()
  updater.stop()
  if (process.platform !== 'win32') supervisor.stopOwnedDaemon()
})

app.on('will-quit', () => {
  stayAwake.dispose()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
