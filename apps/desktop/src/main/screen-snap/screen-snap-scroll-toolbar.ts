import { screen, type BrowserWindow } from 'electron'
import type { ScreenSnapRect } from '@cowoo/shared'

export class ScreenSnapScrollToolbar {
  private scrolling = false
  private scrollToolbar?: ScreenSnapRect
  private scrollWatch?: NodeJS.Timeout
  private scrollIntercepting?: boolean

  constructor(
    private readonly getOverlay: () => BrowserWindow | undefined,
    private readonly interactive: () => boolean
  ) {}

  get active() {
    return this.scrolling
  }

  setScrollMode(active: boolean) {
    if (this.scrolling === active) return
    clearInterval(this.scrollWatch)
    this.scrolling = active
    this.scrollToolbar = undefined
    this.scrollIntercepting = undefined
    this.getOverlay()?.setIgnoreMouseEvents(true, { forward: active })
    if (active) this.scrollWatch = setInterval(() => this.syncScrollToolbar(), 30)
  }

  setScrollToolbarHover(hover: boolean, rect?: ScreenSnapRect) {
    if (!this.scrolling) return
    if (rect && rect.width <= 640 && rect.height <= 96) this.scrollToolbar = rect
    if (hover || rect) this.syncScrollToolbar()
    else this.setScrollIntercept(false)
  }

  private syncScrollToolbar() {
    const bounds = this.getOverlay()?.getBounds()
    const rect = this.scrollToolbar
    if (!bounds || !rect || !this.interactive()) return
    const point = screen.getCursorScreenPoint()
    const x = point.x - bounds.x - rect.x
    const y = point.y - bounds.y - rect.y
    this.setScrollIntercept(x >= 0 && y >= 0 && x < rect.width && y < rect.height)
  }

  private setScrollIntercept(intercept: boolean) {
    if (intercept === this.scrollIntercepting) return
    this.scrollIntercepting = intercept
    this.getOverlay()?.setIgnoreMouseEvents(!intercept, { forward: !intercept })
  }
}
