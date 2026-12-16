import {
  overlayToScreen,
  type ScreenSnapCandidate,
  type ScreenSnapLock,
  type ScreenSnapPermissions,
  type ScreenSnapRect
} from '@cowoo/shared'
import type { Display, Point } from 'electron'
import { canCaptureScreen, type ScreenInspectorAdapter } from './screen-inspector.js'
import { clampScreenRect } from './screen-snap-geometry.js'
import { captureScreenSnapSelection } from './capture-screen-snap-selection.js'
import type { ScreenSnapWindows } from './screen-snap-native-window.js'
import type { ScreenSnapHoverSampler } from './screen-snap-hover-sampler.js'
import { withScreenSnapDeadline } from './screen-snap-deadline.js'

const CAPTURE_TIMEOUT_MS = 10_000

export class ScreenSnapSelectionResolver {
  constructor(
    private readonly inspector: ScreenInspectorAdapter,
    private readonly sampler: ScreenSnapHoverSampler,
    private readonly windows: ScreenSnapWindows,
    private readonly permissions: () => ScreenSnapPermissions
  ) {}

  resolve(request: ScreenSnapLock, display: Display, bounds: ScreenSnapRect, cursor: Point) {
    return withScreenSnapDeadline(
      resolveScreenSnapSelection({
        inspector: this.inspector,
        request,
        display,
        bounds,
        cursor,
        canCapture: canCaptureScreen(this.permissions()),
        sampled: this.sampler.candidate(request.sample, request.depth)
      }),
      CAPTURE_TIMEOUT_MS
    )
  }

  capture(
    candidate: ScreenSnapCandidate,
    point: Point,
    display: Display,
    isCurrent: () => boolean
  ) {
    return withScreenSnapDeadline(
      captureScreenSnapSelection(
        this.inspector,
        candidate,
        point,
        display,
        canCaptureScreen(this.permissions()),
        isCurrent,
        () => this.windows.hideForCapture()
      ),
      CAPTURE_TIMEOUT_MS
    )
  }
}

export type ResolvedScreenSnapSelection = (
  candidate: ScreenSnapCandidate,
  display: Display,
  point: Point,
  isCurrent: () => boolean
) => Promise<void> | void

export async function resolveScreenSnapSelection({
  inspector,
  request,
  display,
  bounds,
  cursor,
  sampled,
  canCapture
}: {
  inspector: ScreenInspectorAdapter
  request: ScreenSnapLock
  display: Display
  bounds: ScreenSnapRect
  cursor: Point
  sampled?: ScreenSnapCandidate
  canCapture: boolean
}): Promise<{ point: Point; candidate?: ScreenSnapCandidate; blockedSelf?: boolean } | undefined> {
  const point = request.point ? overlayToScreen(request.point, bounds) : cursor
  const candidate =
    sampled && clampScreenRect({ ...point, width: 1, height: 1 }, sampled.rect)
      ? sampled
      : undefined
  if (!candidate && !request.region && Math.hypot(point.x - cursor.x, point.y - cursor.y) > 60)
    return
  const origin = request.start ? overlayToScreen(request.start, bounds) : point
  const hit = await inspector.hitTest(origin, display, Boolean(request.region || candidate))
  if (hit.unavailable) return
  if (hit.blockedSelf) return { point, blockedSelf: true }
  if (!request.region) {
    const source = hit.candidates.at(-1)
    return {
      point,
      candidate:
        candidate && source?.windowId === candidate.windowId
          ? candidate
          : hit.candidates[hit.defaultIndex ?? 0]
    }
  }
  if (!canCapture) return
  const onScreen = clampScreenRect(overlayToScreen(request.region, bounds), display.bounds)
  const rect = onScreen && clampScreenRect(onScreen, bounds)
  if (!rect || rect.width < 2 || rect.height < 2) return
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  const sourceHit = await inspector.hitTest(center, display, true)
  if (sourceHit.unavailable) return
  if (sourceHit.blockedSelf) return { point, blockedSelf: true }
  const source = sourceHit.candidates.at(-1)
  return {
    point,
    candidate: {
      mode: 'region',
      appName: source?.appName ?? 'Screen',
      rect,
      windowTitle: source?.windowTitle,
      bundleId: source?.bundleId,
      windowId: source?.windowId,
      pid: source?.pid
    }
  }
}
