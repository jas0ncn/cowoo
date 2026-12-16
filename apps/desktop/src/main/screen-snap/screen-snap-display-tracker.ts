import type { Display, Point } from 'electron'
import { sameScreenRect } from './screen-snap-geometry.js'

export interface ScreenSnapDisplaySource {
  getCursorScreenPoint(): Point
  getDisplayNearestPoint(point: Point): Display
}

export class ScreenSnapDisplayTracker {
  current?: Display
  private watch?: NodeJS.Timeout

  constructor(private readonly source: ScreenSnapDisplaySource) {}

  get cursor() {
    return this.source.getCursorScreenPoint()
  }

  reset() {
    const cursor = this.cursor
    const display = this.source.getDisplayNearestPoint(cursor)
    this.current = display
    return { cursor, display }
  }

  follow(shouldFollow: () => boolean, stay: () => void, move: (display: Display) => void) {
    this.watch = setInterval(() => {
      if (!shouldFollow()) return
      const old = this.current
      const display = this.source.getDisplayNearestPoint(this.cursor)
      if (display.id === old?.id && sameScreenRect(display.bounds, old.bounds)) stay()
      else {
        this.current = display
        move(display)
      }
    }, 50)
  }

  stop() {
    clearInterval(this.watch)
  }
}
