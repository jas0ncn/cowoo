import type { BrowserWindow } from 'electron'
import type { ScreenSnapWindowManager } from './screen-snap-window-manager.js'

export type SnapWindow = {
  win: BrowserWindow
  ready: Promise<void>
  rendererReady(): void
}

export function usableWindow(entry?: SnapWindow) {
  return entry && !entry.win.isDestroyed() ? entry.win : undefined
}

export type ScreenSnapWindows = Pick<
  ScreenSnapWindowManager,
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
