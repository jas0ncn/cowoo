import { screen, type BrowserWindow, type Display } from 'electron'
import type { ScreenSnapFocus } from '@cowoo/shared'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import type { ScreenSnapController } from './screen-snap-controller.js'
import { getMacWindowNumber } from './screen-snap-window-identity.js'

export type PickerMainLink = Pick<
  ScreenSnapMainLink,
  'preparePicker' | 'isMainFullscreenActiveSpace' | 'openMainAndCloseMini'
>
type Session = Pick<ScreenSnapController, 'getState' | 'close'>

function onDisplay(win: BrowserWindow | null, display: Display): win is BrowserWindow {
  return (
    !!win &&
    !win.isDestroyed() &&
    win.isVisible() &&
    !win.isMinimized() &&
    screen.getDisplayMatching(win.getBounds()).id === display.id
  )
}

function fullscreen(win: BrowserWindow) {
  return win.isFullScreen() || win.isSimpleFullScreen()
}

export class ScreenSnapMainLink {
  private suppressMainFocusCloseUntil = 0

  constructor(
    private readonly mainWindow: () => BrowserWindow | null,
    private readonly ensureMainWindow: () => BrowserWindow,
    private readonly panel: () => BrowserWindow | undefined,
    private readonly session: () => Session,
    private readonly inspector: ScreenInspectorAdapter,
    private readonly platform = process.platform
  ) {}

  readonly openMainAndCloseMini = (target: ScreenSnapFocus) => {
    this.revealMain((win) => win.webContents.send('cowoo:focus-thread', target))
  }

  readonly openShortcutSettings = () => {
    this.revealMain((win) => win.webContents.send('cowoo:open-settings', 'screenSnap'))
  }

  private revealMain(navigate: (win: BrowserWindow) => void) {
    const win = this.ensureMainWindow()
    this.session().close()
    const publish = () => {
      if (win.isDestroyed()) return
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      navigate(win)
    }
    if (win.webContents.isLoadingMainFrame()) win.webContents.once('did-finish-load', publish)
    else publish()
  }

  readonly syncMainSessionSilent = (target: ScreenSnapFocus) => {
    const win = this.mainWindow()
    if (win && !win.isDestroyed()) win.webContents.send('cowoo:sync-thread-silent', target)
  }

  readonly attachMainWindowCoexistence = (win: BrowserWindow) => {
    const activated = () => {
      if (Date.now() < this.suppressMainFocusCloseUntil || this.mainWindow() !== win) return
      const panel = this.panel()
      if (!panel || panel.isDestroyed() || this.session().getState().mode !== 'chatting') return
      // Returning to a Space can emit 'show' for an unfocused window behind another app.
      if (onDisplay(win, screen.getDisplayMatching(panel.getBounds())) && win.isFocused())
        this.session().close()
    }
    win.on('focus', activated)
    win.on('show', activated)
    win.once('closed', () => {
      win.off('focus', activated)
      win.off('show', activated)
    })
  }

  async isMainFullscreenActiveSpace(display: Display) {
    const win = this.mainWindow()
    if (this.platform !== 'darwin' || !onDisplay(win, display) || !fullscreen(win)) return false
    if (win.isFocused()) return true
    const id = getMacWindowNumber(win)
    if (!id) return false
    const result = await this.inspector.windowOrder?.('checkSelfAtCenter', display, id)
    return (
      !!result?.onScreen && this.mainWindow() === win && onDisplay(win, display) && fullscreen(win)
    )
  }

  async lowerMainWindowForPicker(display: Display, current: () => boolean) {
    const win = this.mainWindow()
    if (
      this.platform !== 'darwin' ||
      !onDisplay(win, display) ||
      fullscreen(win) ||
      !win.isFocused()
    )
      return
    const id = getMacWindowNumber(win)
    if (!id || !this.inspector.windowOrder) return
    const valid = () =>
      current() && this.mainWindow() === win && onDisplay(win, display) && !fullscreen(win)
    const anchor = await this.inspector.windowOrder('behindAnchor', display, id)
    const pid = anchor?.topExternalBehindPid
    if (!anchor?.onScreen || !pid || !valid() || !win.isFocused()) return
    this.suppressMainFocusCloseUntil = Date.now() + 350
    win.blur()
    if (anchor.desktopWindowId) {
      try {
        win.moveAbove(`window:${anchor.desktopWindowId}:0`)
        // Some macOS versions accept a cross-level move without changing the Z order.
        const after = await this.inspector.windowOrder('behindAnchor', display, id)
        if (!after?.onScreen || after.topExternalBehindPid !== pid) return
      } catch {
        // A vanished wallpaper anchor can also make moveAbove throw.
      }
    }
    if (valid()) await this.inspector.activateBehindApp?.(pid, id, display)
  }

  async preparePicker(display: Display, current: () => boolean) {
    if (await this.isMainFullscreenActiveSpace(display)) return true
    if (current()) await this.lowerMainWindowForPicker(display, current)
    return false
  }
}
