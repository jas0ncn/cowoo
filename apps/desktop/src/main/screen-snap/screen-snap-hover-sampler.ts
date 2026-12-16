import { overlayToScreen, type ScreenSnapCandidate, type ScreenSnapRect } from '@cowoo/shared'
import type { Display, Point } from 'electron'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import { withScreenSnapDeadline } from './screen-snap-deadline.js'

export class ScreenSnapHoverSampler {
  private revision = 0
  private sampleId = 0
  private pending?: number
  private candidates: ScreenSnapCandidate[] = []
  private defaultDepth = 0
  private last = 0

  constructor(private readonly inspector: ScreenInspectorAdapter) {}

  clear() {
    this.last = 0
    ++this.revision
    ++this.sampleId
    this.pending = undefined
    this.candidates = []
    this.inspector.clearCache?.()
  }

  candidate(sample?: number, depth = this.defaultDepth) {
    return sample === this.sampleId ? this.candidates[depth] : undefined
  }

  hasPid(pid: number) {
    return this.candidates.some((candidate) => candidate.pid === pid)
  }

  async sample(
    point: Point,
    cursor: Point,
    bounds: ScreenSnapRect,
    display: Display,
    windowOnly: boolean
  ) {
    const revision = this.revision
    const now = Date.now()
    if (this.pending === revision || now - this.last < 20) return null
    const absolute = overlayToScreen(point, bounds)
    if (Math.hypot(cursor.x - absolute.x, cursor.y - absolute.y) > 60) return null
    if (
      cursor.x < bounds.x ||
      cursor.y < bounds.y ||
      cursor.x >= bounds.x + bounds.width ||
      cursor.y >= bounds.y + bounds.height
    )
      return null
    this.last = now
    this.pending = revision
    try {
      // During the macOS panel opening animation a stationary pointer can emit a
      // scaled renderer coordinate. Use the live screen point for the AX query.
      const hit = await withScreenSnapDeadline(
        this.inspector.hitTest(cursor, display, windowOnly),
        2200
      )
      if (revision !== this.revision) return null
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
