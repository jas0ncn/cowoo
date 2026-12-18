import type { BrowserWindow } from 'electron'
import { getMacWindowNumber } from './screen-snap-window-identity.js'

export type WindowOnScreen = (windowId: number) => Promise<boolean | undefined>

export function joinSnapSpaces(win: BrowserWindow) {
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
}

// A window ordered on another Space can still report isVisible() and even be key.
// Order without activating the app until WindowServer places it on the active Space.
export async function presentSnapWindow(
  win: BrowserWindow,
  kind: 'panel' | 'overlay',
  current: () => boolean,
  onScreen?: WindowOnScreen
) {
  const panel = kind === 'panel'
  const valid = () => current() && !win.isDestroyed()
  const order = (force = false) => {
    win.setAlwaysOnTop(true, panel ? 'modal-panel' : 'floating')
    joinSnapSpaces(win)
    if (force || !panel || !win.isVisible() || !win.isFocused()) win.showInactive()
  }
  order()
  const id = onScreen && getMacWindowNumber(win)
  if (id && onScreen) {
    const visible = await onScreen(id)
    if (!valid()) return false
    if (visible === false) {
      // Rejoin once if the system retained a stale Space assignment after hide/show.
      win.setVisibleOnAllWorkspaces(false, {
        visibleOnFullScreen: false,
        skipTransformProcessType: true
      })
      order(true)
      await new Promise<void>((resolve) => setTimeout(resolve, 60))
      if (!valid() || !(await onScreen(id))) return false
    }
  }
  if (!valid() || !win.isVisible()) return false
  if (panel && !win.isFocused()) win.focus()
  return valid() && win.isVisible()
}
