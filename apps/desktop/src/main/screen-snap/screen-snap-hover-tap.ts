import { screen, type BrowserWindow } from 'electron'
import type { ScreenSnapSessionState } from '@cowoo/shared'
import { containsScreenPoint } from './screen-snap-geometry.js'
import { MacScreenHelperClient } from './mac-screen-helper-client.js'
import type { ScreenSnapWindowManager } from './screen-snap-window-manager.js'

type TapState = Pick<ScreenSnapSessionState, 'permissions' | 'mode' | 'submitting' | 'marqueeState'>
type Client = Pick<MacScreenHelperClient, 'request' | 'onTapEvent' | 'dispose'>

function visible(win?: BrowserWindow | null): win is BrowserWindow {
  return !!win && !win.isDestroyed() && win.isVisible()
}

export class ScreenSnapHoverTap {
  private picking = false
  private failed = false
  private generation = 0
  refreshBounds?: () => void
  private end?: () => void

  constructor(
    private readonly windows: Pick<ScreenSnapWindowManager, 'overlay' | 'panel'>,
    private readonly guide: () => BrowserWindow | null | undefined,
    private readonly clearHover: () => void,
    private readonly create: () => Client = () => new MacScreenHelperClient()
  ) {}

  present(active: boolean, state: TapState) {
    this.picking = active
    this.failed = false
    this.sync(state)
  }

  sync(state: TapState) {
    const enabled =
      this.picking &&
      state.permissions.accessibility &&
      !state.submitting &&
      !state.marqueeState &&
      ['picking', 'locked', 'repicking'].includes(state.mode)
    if (!enabled) {
      this.end?.()
      this.failed = false
      return
    }
    if (this.end || this.failed) return
    const { overlay, panel } = this.windows
    if (!visible(overlay) || !visible(panel)) return
    // A dedicated helper keeps the tap responsive during AX queries and image encoding.
    const client = this.create()
    const watch = ++this.generation
    let armed = false
    let dragging = false
    let origin: { x: number; y: number } | undefined
    let pending = false
    let dirty = false
    const failed = () => {
      if (watch !== this.generation) return
      this.failed = true
      this.end?.()
    }
    const refresh = async () => {
      if (watch !== this.generation) return
      if (!visible(overlay) || !visible(panel)) return failed()
      if (pending) {
        dirty = true
        return
      }
      pending = true
      const guide = this.guide()
      const passthroughRects = [panel.getBounds()]
      if (visible(guide)) passthroughRects.push(guide.getBounds())
      const reply = await client
        .request(
          'hoverTap',
          {
            active: true,
            watch,
            passthroughRects,
            displayWorkAreas: screen.getAllDisplays().map((display) => display.workArea)
          },
          550
        )
        .catch(() => undefined)
      pending = false
      if (watch !== this.generation) return
      if (
        !reply ||
        typeof reply !== 'object' ||
        !('active' in reply) ||
        !reply.active ||
        !visible(overlay) ||
        !visible(panel)
      )
        return failed()
      if (dirty) {
        dirty = false
        return void refresh()
      }
      if (!armed && !dragging) {
        overlay.setIgnoreMouseEvents(true)
        armed = true
      }
    }
    client.onTapEvent = (data) => {
      if (watch !== this.generation) return
      if (data.event === 'hoverTapDisabled') return failed()
      if (!armed || data.watch !== watch || !visible(overlay) || !visible(panel)) return
      if (
        typeof data.x !== 'number' ||
        typeof data.y !== 'number' ||
        !Number.isFinite(data.x) ||
        !Number.isFinite(data.y)
      )
        return
      if (data.event === 'tapLeave') return this.clearHover()
      // Geometry may have changed since the native tap queued this event.
      const global = { x: data.x, y: data.y }
      const guide = this.guide()
      if (
        !dragging &&
        !(origin && data.phase === 'drag') &&
        (containsScreenPoint(panel.getBounds(), global) ||
          (visible(guide) && containsScreenPoint(guide.getBounds(), global)))
      ) {
        if (origin && data.phase === 'up') {
          origin = undefined
          overlay.webContents.send('cowoo:screen-snap-display')
        }
        return this.clearHover()
      }
      const box = overlay.getBounds()
      const point = { x: Math.round(data.x - box.x), y: Math.round(data.y - box.y) }
      if (!origin && (point.x < 0 || point.y < 0 || point.x >= box.width || point.y >= box.height))
        return
      const send = (event: Electron.MouseInputEvent) => overlay.webContents.sendInputEvent(event)
      if (data.event === 'tapHover') {
        send({ type: 'mouseMove', ...point })
        return
      }
      if (data.event !== 'tapPointer') return
      if (data.phase === 'scroll' && typeof data.deltaY === 'number' && data.deltaY) {
        overlay.webContents.send('cowoo:screen-snap-depth', Math.sign(data.deltaY))
        return
      }
      if (data.phase === 'down') {
        origin = point
        send({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 })
      } else if (origin && data.phase === 'drag') {
        if (!dragging && Math.hypot(point.x - origin.x, point.y - origin.y) > 8) {
          dragging = true
          overlay.setIgnoreMouseEvents(false)
        }
        send({ type: 'mouseMove', ...point, modifiers: ['leftbuttondown'] })
      } else if (origin && data.phase === 'up') {
        send({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 })
        origin = undefined
        if (dragging) failed()
      }
    }
    const interval = setInterval(refresh, 240)
    const reposition = () => {
      void refresh()
    }
    this.refreshBounds = reposition
    panel.on('move', reposition)
    panel.on('resize', reposition)
    this.end = () => {
      ++this.generation
      this.end = undefined
      this.refreshBounds = undefined
      clearInterval(interval)
      if (!panel.isDestroyed()) {
        panel.removeListener('move', reposition)
        panel.removeListener('resize', reposition)
      }
      client.onTapEvent = undefined
      if (visible(overlay)) {
        if (origin) overlay.webContents.send('cowoo:screen-snap-display')
        overlay.setIgnoreMouseEvents(false)
      }
      void client.request('hoverTap', { active: false, watch }, 250).finally(() => client.dispose())
    }
    void refresh()
  }
}
