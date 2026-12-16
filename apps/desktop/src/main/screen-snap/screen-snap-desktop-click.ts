import { screen, type BrowserWindow, type Point, type Rectangle } from 'electron'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import type { ScreenSnapController } from './screen-snap-controller.js'
import { withScreenSnapDeadline } from './screen-snap-deadline.js'

function contains(rect: Rectangle, point: Point) {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  )
}

export class ScreenSnapDesktopClick {
  private panel?: BrowserWindow
  private stop?: () => void
  private fallback = false
  private timer?: NodeJS.Timeout
  private revision = 0

  constructor(
    private readonly inspector: ScreenInspectorAdapter,
    private readonly session: Pick<ScreenSnapController, 'getState' | 'hasDraft' | 'close'>
  ) {}

  sync(panel?: BrowserWindow) {
    const { mode, submitting } = this.session.getState()
    const next = mode === 'chatting' && !submitting ? panel : undefined
    if (next === this.panel) return
    const revision = ++this.revision
    clearTimeout(this.timer)
    this.panel?.off('blur', this.blur)
    this.stop?.()
    this.stop = undefined
    this.panel = next
    if (!next) return
    this.fallback = !this.inspector.watchDesktopClick
    next.on('blur', this.blur)
    this.stop = this.inspector.watchDesktopClick?.(
      (point) => {
        if (this.canDismiss(revision, point)) this.session.close()
      },
      () => {
        if (revision === this.revision) this.fallback = true
      }
    )
  }

  private canDismiss(revision: number, point: Point) {
    const { mode, busy, marqueeState, submitting } = this.session.getState()
    const panel = this.panel
    return (
      revision === this.revision &&
      mode === 'chatting' &&
      !busy &&
      !submitting &&
      !marqueeState &&
      !this.session.hasDraft() &&
      panel &&
      !panel.isDestroyed() &&
      panel.isVisible() &&
      !contains(panel.getBounds(), point)
    )
  }

  private readonly blur = () => {
    if (!this.fallback) return
    clearTimeout(this.timer)
    const revision = this.revision
    const point = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(point)
    if (!contains(display.workArea, point) || !this.canDismiss(revision, point)) return
    this.timer = setTimeout(async () => {
      if (!this.canDismiss(revision, point) || this.panel?.isFocused()) return
      const hit = await withScreenSnapDeadline(
        this.inspector.hitTest(point, display, true),
        2200
      ).catch(() => null)
      if (
        hit &&
        !hit.unavailable &&
        !hit.blockedSelf &&
        !hit.candidates.length &&
        !this.panel?.isFocused() &&
        this.canDismiss(revision, point)
      )
        this.session.close()
    }, 80)
  }
}
