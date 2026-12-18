import { join } from 'node:path'
import { app, autoUpdater, powerMonitor, screen, type BrowserWindow } from 'electron'
import type { ScreenSnapSettings, ScreenSnapTarget, TccPermissionKind } from '@cowoo/shared'
import { ScreenSnapMainLink } from './screen-snap-main-link.js'
import { ScreenSnapDesktopClick } from './screen-snap-desktop-click.js'
import { TccPermissionGuide } from '../macos-tcc/tcc-permission-guide.js'
import { registerScreenSnapIpc } from './register-screen-snap-ipc.js'
import { canCaptureScreen, createScreenInspector } from './screen-inspector.js'
import { ScreenSnapController } from './screen-snap-controller.js'
import { ScreenSnapHoverTap } from './screen-snap-hover-tap.js'
import { ScreenSnapShortcut } from './screen-snap-shortcut.js'
import {
  recordScreenSnapUse,
  readScreenSnapSettings,
  writeScreenSnapSettings
} from './screen-snap-settings-store.js'
import { ScreenSnapWindowManager } from './screen-snap-window-manager.js'
import { QuickAskActivityTracker } from './quick-ask-activity-tracker.js'
import { screenSnapWindowIdentity } from './screen-snap-window-identity.js'
import { watchSnapSpaces } from './screen-snap-space.js'

export function bootstrapScreenSnap(
  mainWindow: () => BrowserWindow | null,
  ensureMainWindow: () => BrowserWindow
) {
  const settingsFile = join(app.getPath('userData'), 'screen-snap-settings.json')
  let settings = readScreenSnapSettings(settingsFile)
  let workspaceContext: ScreenSnapTarget | null = null
  const inspector = createScreenInspector((point) =>
    screenSnapWindowIdentity([windows.overlay, windows.panel], [mainWindow(), guide.window], point)
  )
  const windows = new ScreenSnapWindowManager(
    () => controller.close(),
    () => controller.syncOverlayBounds(),
    () => controller.close(),
    () => controller.cancelSelection(true),
    inspector.windowOnScreen
  )
  const link = new ScreenSnapMainLink(
    mainWindow,
    ensureMainWindow,
    () => windows.panel,
    () => controller,
    inspector
  )
  const controller: ScreenSnapController = new ScreenSnapController(
    screen,
    inspector,
    windows,
    (state) => {
      settings = recordScreenSnapUse(settingsFile, settings, state.mode)
      desktopClick.sync(windows.panel)
      tap.sync(state)
      const main = mainWindow()
      if (main && !main.isDestroyed()) main.webContents.send('cowoo:screen-snap-state', state)
    },
    link
  )
  const desktopClick = new ScreenSnapDesktopClick(inspector, controller)
  const guide = new TccPermissionGuide(() => inspector.checkPermissions())
  const tap = new ScreenSnapHoverTap(windows, () => guide.window, controller.clearHover)
  windows.onPanelBoundsChanged = () => tap.refreshBounds?.()
  windows.onOverlayPicking = (active) => tap.present(active, controller.getState())

  const activity = new QuickAskActivityTracker((recentSessions) =>
    controller.update({ recentSessions })
  )

  function getSettings() {
    return {
      settings,
      shortcutStatus: shortcut.getStatus(),
      tccGuideOpen: Boolean(guide.window && !guide.window.isDestroyed()),
      permissions: inspector.checkPermissions()
    }
  }
  function setSettings(patch: Partial<ScreenSnapSettings>) {
    const next = { ...settings, ...patch }
    const status = shortcut.save(settings, next, () => writeScreenSnapSettings(settingsFile, next))
    if (status) return { ...getSettings(), shortcutStatus: status }
    settings = next
    return getSettings()
  }

  function openGuide(kind: TccPermissionKind, fromPicker: boolean, resumeDrawing = false) {
    const repick =
      controller.getState().mode === 'chatting' || controller.getState().mode === 'repicking'
    if (fromPicker && !(resumeDrawing && repick && controller.getState().mode === 'chatting'))
      controller.close()
    void guide.open(
      kind,
      fromPicker
        ? () => {
            if (
              kind === 'accessibility' &&
              !inspector.checkPermissions().accessibility &&
              !settings.dismissedAccessibilityBanner
            ) {
              try {
                setSettings({ dismissedAccessibilityBanner: true })
              } catch {
                /* Show the picker even if preferences cannot be saved. */
              }
            }
            const drawing = resumeDrawing && canCaptureScreen(inspector.checkPermissions())
            if (repick && resumeDrawing && !drawing) return
            controller.pick(repick, drawing)
          }
        : undefined
    )
  }

  function startMarquee() {
    const { mode, busy, submitting } = controller.getState()
    if (busy || submitting || mode === 'idle') return
    if (!canCaptureScreen(inspector.checkPermissions())) {
      openGuide('screen-capture', true, true)
      return
    }
    controller.pick(mode === 'chatting' || mode === 'repicking', true)
  }

  const shortcut = new ScreenSnapShortcut(() => {
    guide.close(false)
    controller.toggle()
  })

  const settingsApi = {
    getSettings,
    setSettings,
    recordShortcut: (active: boolean) => shortcut.record(active, settings),
    getWorkspaceContext: () => workspaceContext,
    setWorkspaceContext: (target: ScreenSnapTarget | null) => {
      workspaceContext = target
    }
  }
  registerScreenSnapIpc({
    controller,
    windows,
    guide,
    mainWindow,
    activity,
    openMain: link.openMainAndCloseMini,
    syncMainSession: link.syncMainSessionSilent,
    openGuide,
    startMarquee,
    settings: settingsApi,
    markRead: (read) => {
      if (windows.panel?.isVisible() && windows.panel.isFocused()) {
        const main = mainWindow()
        if (main) {
          main.webContents.send('cowoo:thread-read-synced', read)
          return true
        }
      }
      return false
    }
  })
  void app.whenReady().then(() => {
    app.once('before-quit', watchSnapSpaces(controller))
    shortcut.apply(settings)
    powerMonitor.on('lock-screen', closeOnLock)
  })
  function closeOnLock() {
    controller.close()
  }
  const cleanupForQuit = () => {
    powerMonitor.removeListener('lock-screen', closeOnLock)
    shortcut.dispose()
    guide.close(false)
    controller.dispose()
  }
  app.on('before-quit', cleanupForQuit)
  // quitAndInstall closes windows before before-quit; destroy close-prevented snap windows first.
  autoUpdater.on('before-quit-for-update', cleanupForQuit)
  const stopRecording = () => shortcut.record(false, settings)
  function attachMainWindow(win: BrowserWindow) {
    link.attachMainWindowCoexistence(win)
    win.on('blur', stopRecording)
    win.on('hide', stopRecording)
    win.webContents.on('render-process-gone', stopRecording)
    win.webContents.on('did-start-loading', stopRecording)
    win.once('closed', stopRecording)
  }
  // Register at app readiness, but wait for the main renderer's saved locale to notify.
  return {
    ...settingsApi,
    attachMainWindow,
    notifyShortcutConflict: () => shortcut.notifyConflict(settings, link.openShortcutSettings)
  }
}
