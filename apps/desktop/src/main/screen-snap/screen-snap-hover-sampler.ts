import {
  overlayToScreen,
  type ScreenSnapCandidate,
  type ScreenSnapLock,
  type ScreenSnapRect
} from '@cowoo/shared'
import type { Point } from 'electron'
import type { ScreenSnapDisplayTracker } from './screen-snap-display-tracker.js'
import type { ScreenSnapWindows } from './screen-snap-native-window.js'
import { containsScreenPoint } from './screen-snap-geometry.js'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import { withScreenSnapDeadline } from './screen-snap-deadline.js'

export class ScreenSnapHoverSampler {
  private revision = 0
  private sampleId = 0
  private pending?: number
  private candidates: ScreenSnapCandidate[] = []
  private defaultDepth = 0
  private last = 0

  private previewActive = false

  constructor(
    private readonly inspector: ScreenInspectorAdapter,
    private readonly windows: ScreenSnapWindows,
    private readonly display: ScreenSnapDisplayTracker,
    private readonly clearSelf: () => void
  ) {}

  leave() {
    this.reset()
    this.clearSelf()
    this.windows.send('cowoo:screen-snap-hover-clear', undefined)
  }

  private covered(...points: Point[]) {
    const panel = this.windows.getPanelBounds()
    if (!panel || !points.some((point) => containsScreenPoint(panel, point))) return false
    this.leave()
    return true
  }

  checkPointer() {
    if (this.previewActive) this.covered(this.display.cursor)
  }

  blocksSelection(request: ScreenSnapLock, bounds: ScreenSnapRect, cursor: Point) {
    if (request.region)
      return !!request.start && this.covered(overlayToScreen(request.start, bounds))
    return this.covered(cursor, request.point ? overlayToScreen(request.point, bounds) : cursor)
  }

  private reset() {
    this.previewActive = false
    this.last = 0
    ++this.revision
    ++this.sampleId
    this.pending = undefined
    this.candidates = []
  }

  clear() {
    this.reset()
    this.inspector.clearCache?.()
  }

  candidate(sample?: number, depth = this.defaultDepth) {
    return sample === this.sampleId ? this.candidates[depth] : undefined
  }

  hasPid(pid: number) {
    return this.candidates.some((candidate) => candidate.pid === pid)
  }

  async sample(point: Point, bounds: ScreenSnapRect, windowOnly: boolean) {
    const { current: display, cursor } = this.display
    const absolute = overlayToScreen(point, bounds)
    if (!display || this.covered(cursor, absolute)) return null
    const revision = this.revision
    const now = Date.now()
    if (this.pending === revision || now - this.last < 20) return null
    if (Math.hypot(cursor.x - absolute.x, cursor.y - absolute.y) > 60) return null
    if (!containsScreenPoint(bounds, cursor)) return null
    this.previewActive = true
    this.last = now
    this.pending = revision
    try {
      // During the macOS panel opening animation a stationary pointer can emit a
      // scaled renderer coordinate. Use the live screen point for the AX query.
      const hit = await withScreenSnapDeadline(
        this.inspector.hitTest(cursor, display, windowOnly),
        2200
      )
      if (revision !== this.revision || this.covered(cursor, this.display.cursor)) return null
      this.candidates = hit.candidates
      this.defaultDepth = hit.defaultIndex ?? 0
      return { ...hit, id: ++this.sampleId, bounds }
    } catch {
      return null
    } finally {
      if (this.pending === revision) this.pending = undefined
    }
  }
}
