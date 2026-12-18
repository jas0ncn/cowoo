import type { BrowserWindow } from 'electron'
import { createAuxiliaryWindow } from './auxiliary-window.js'
import type { ScreenSnapWindowManager } from './screen-snap-window-manager.js'

export type SnapWindow = {
  win: BrowserWindow
  ready: Promise<void>
  rendererReady(): void
}

export function createSnapWindow(overlay: boolean): SnapWindow {
  const { win, loaded } = createAuxiliaryWindow(
    overlay ? 'screen-snap-overlay' : 'screen-snap-panel',
    {
      focusable: !overlay,
      movable: !overlay
    }
  )
  const renderer = Promise.withResolvers<void>()
  return {
    win,
    ready: Promise.all([loaded, renderer.promise]).then(() => {}),
    rendererReady: renderer.resolve
  }
}

export function usableWindow(entry?: SnapWindow) {
  return entry && !entry.win.isDestroyed() ? entry.win : undefined
}

export function watchSnapRenderer(win: BrowserWindow, discard: () => void) {
  const contents = win.webContents
  win.on('unresponsive', discard)
  contents.on('render-process-gone', discard)
  contents.on('did-start-loading', () => {
    if (win.isVisible()) discard()
  })
  // Only this auxiliary window's main frame can invalidate its cached ready state.
  contents.ipc.on('cowoo:screen-snap-renderer-failed', (event) => {
    if (!win.isDestroyed() && event.senderFrame === contents.mainFrame) discard()
  })
}

export type ScreenSnapWindows = Pick<
  ScreenSnapWindowManager,
  | 'getPanelBounds'
  | 'getOverlayBounds'
  | 'hasOpenPanel'
  | 'showPicker'
  | 'showOverlay'
  | 'lock'
  | 'chat'
  | 'releaseOverlay'
  | 'destroyOverlay'
  | 'avoidSelection'
  | 'sendScrollPreview'
  | 'setScrollMode'
  | 'setScrollToolbarHover'
  | 'hideForCapture'
  | 'hide'
  | 'send'
  | 'dispose'
>
