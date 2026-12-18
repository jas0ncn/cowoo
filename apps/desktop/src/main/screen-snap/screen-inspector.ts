import { release } from 'node:os'
import { app, desktopCapturer, systemPreferences, type Display, type Point } from 'electron'
import {
  MAX_SCREEN_SNAP_LONG_IMAGE_BYTES,
  ScreenSnapLongImageSchema,
  ScreenSnapScrollSampleSchema,
  ScreenSnapScrollPendingSchema,
  ScreenSnapExtractResultSchema,
  ScreenSnapHitResultSchema,
  ScreenSnapWindowOrderSchema,
  ScreenSnapIconResultSchema,
  ScreenSnapImageResultSchema,
  type ScreenSnapCandidate,
  type ScreenSnapPermissions,
  type ScreenSnapRect,
  type ScreenSnapScrollSample,
  type ScreenSnapScrollProgress
} from '@cowoo/shared'
import { MacScreenHelperClient } from './mac-screen-helper-client.js'

const MAX_IMAGE_BYTES = 4 * 1024 * 1024
export type CaptureImage = { mimeType: 'image/png' | 'image/jpeg'; bytes: Buffer }
export type LongCapture = CaptureImage & {
  width: number
  height: number
  frameCount: number
  screens: number
}
export interface ScreenScrollInspector {
  supported(permissions: ScreenSnapPermissions): boolean
  start(
    candidate: ScreenSnapCandidate,
    display: Display
  ): Promise<ScreenSnapScrollSample | undefined>
  step(): Promise<ScreenSnapScrollSample | undefined>
  finish(
    allowPartial: boolean
  ): Promise<LongCapture | { progress: ScreenSnapScrollProgress } | undefined>
  cancel(): void
}
export type ScreenHit = ReturnType<typeof ScreenSnapHitResultSchema.parse>
type WindowIdentity = (point: Point) => {
  ignoreWindowIds: number[]
  ownPids: number[]
  blockedSelf: boolean
}
type Extracted = Omit<ReturnType<typeof ScreenSnapExtractResultSchema.parse>, 'capture'> & {
  capture?: CaptureImage
}

function decodeCapture(data: unknown): CaptureImage | undefined {
  const parsed = ScreenSnapImageResultSchema.safeParse(data)
  if (!parsed.success) return
  const bytes = Buffer.from(parsed.data.image, 'base64')
  if (bytes.length > 0 && bytes.length < MAX_IMAGE_BYTES)
    return { mimeType: parsed.data.mimeType, bytes }
}

export function canCaptureScreen(permissions: ScreenSnapPermissions) {
  return permissions.screenRecording && !permissions.screenRecordingRequiresRestart
}

export interface ScreenInspectorAdapter {
  windowOnScreen?(windowId: number): Promise<boolean | undefined>
  windowOrder?(
    command: 'behindAnchor' | 'checkSelfAtCenter',
    display: Display,
    mainWindowId: number
  ): Promise<ReturnType<typeof ScreenSnapWindowOrderSchema.parse> | undefined>
  activateBehindApp?(pid: number, mainWindowId: number, display: Display): Promise<void>
  watchDesktopClick?(click: (point: Point) => void, unavailable: () => void): () => void
  scroll?: ScreenScrollInspector
  warmUp?(point: Point, display: Display): void
  clearCache?(): void
  checkPermissions(): ScreenSnapPermissions
  hitTest(point: Point, display: Display, windowOnly?: boolean): Promise<ScreenHit>
  extractContext(candidate: ScreenSnapCandidate, point: Point, display: Display): Promise<Extracted>
  captureRegion(
    rect: ScreenSnapRect,
    display: Display,
    beforeFallback: () => Promise<void>
  ): Promise<CaptureImage | undefined>
  getAppIcon(pid: number): Promise<string | null>
  dispose(): void
}

class FallbackScreenInspector implements ScreenInspectorAdapter {
  checkPermissions(): ScreenSnapPermissions {
    return {
      platformSupported: false,
      accessibility: false,
      screenRecording: false,
      screenRecordingRequiresRestart: false
    }
  }

  async hitTest(_point: Point, _display: Display): Promise<ScreenHit> {
    return { candidates: [], blockedSelf: false, unavailable: true }
  }
  async extractContext(
    _candidate: ScreenSnapCandidate,
    _point: Point,
    _display: Display
  ): Promise<Extracted> {
    return {}
  }
  async getAppIcon(_pid: number): Promise<string | null> {
    return null
  }
  dispose() {}

  async captureRegion(
    rect: ScreenSnapRect,
    display: Display,
    beforeFallback: () => Promise<void>
  ): Promise<CaptureImage | undefined> {
    try {
      await beforeFallback()
      const scale = display.scaleFactor
      const { bounds } = display
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.ceil(bounds.width * scale),
          height: Math.ceil(bounds.height * scale)
        }
      })
      const thumbnail = sources.find(
        (source) => source.display_id === String(display.id)
      )?.thumbnail
      if (!thumbnail || thumbnail.isEmpty()) return
      const { width, height } = thumbnail.getSize()
      const xScale = width / bounds.width
      const yScale = height / bounds.height
      const x = Math.ceil((rect.x - bounds.x) * xScale)
      const y = Math.ceil((rect.y - bounds.y) * yScale)
      const right = Math.floor((rect.x + rect.width - bounds.x) * xScale)
      const bottom = Math.floor((rect.y + rect.height - bounds.y) * yScale)
      if (right <= x || bottom <= y) return
      let image = thumbnail.crop({ x, y, width: right - x, height: bottom - y })
      const size = image.getSize()
      if (Math.max(size.width, size.height) > 2048) {
        image = image.resize(size.width >= size.height ? { width: 2048 } : { height: 2048 })
      }
      if (image.isEmpty()) return
      const png = image.toPNG()
      if (png.length < MAX_IMAGE_BYTES) return { bytes: png, mimeType: 'image/png' }
      for (const quality of [88, 70, 50]) {
        const jpeg = image.toJPEG(quality)
        if (jpeg.length < MAX_IMAGE_BYTES) return { bytes: jpeg, mimeType: 'image/jpeg' }
      }
    } catch {
      return undefined
    }
  }
}

class MacScreenInspector extends FallbackScreenInspector {
  private readonly helper = new MacScreenHelperClient()
  private readonly grantedAtLaunch = systemPreferences.getMediaAccessStatus('screen') === 'granted'
  private readonly icons = new Map<number, string>()

  constructor(private readonly identifyWindows: WindowIdentity) {
    super()
  }

  readonly scroll: ScreenScrollInspector = {
    supported: (permissions) =>
      Number.parseInt(release(), 10) >= 23 && canCaptureScreen(permissions),
    start: async (candidate, display) => {
      if (!this.scroll.supported(this.checkPermissions()) || !candidate.windowId) return
      const { rect } = candidate
      return this.scrollProgress('scrollCaptureStart', {
        ...this.identifyWindows({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }),
        display: display.bounds,
        rect,
        targetWindowId: candidate.windowId,
        excludePids: this.excludedPids()
      })
    },
    step: () => this.scrollProgress('scrollCaptureStep', {}),
    finish: async (allowPartial) => {
      const data = await this.helper.request('scrollCaptureFinish', { allowPartial }, 8000)
      const pending = ScreenSnapScrollPendingSchema.safeParse(data).data
      if (pending) return pending
      const output = ScreenSnapLongImageSchema.safeParse(data).data
      if (!output) return
      const { image, ...metadata } = output
      const bytes = Buffer.from(image, 'base64')
      if (bytes.length > 0 && bytes.length < MAX_SCREEN_SNAP_LONG_IMAGE_BYTES)
        return { ...metadata, bytes }
    },
    cancel: () => this.helper.cancelScrollCapture()
  }

  private async scrollProgress(command: string, data: object) {
    return ScreenSnapScrollSampleSchema.safeParse(await this.helper.request(command, data, 3500))
      .data
  }

  checkPermissions(): ScreenSnapPermissions {
    const screenRecording = systemPreferences.getMediaAccessStatus('screen') === 'granted'
    return {
      platformSupported: true,
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
      screenRecording,
      screenRecordingRequiresRestart: screenRecording && !this.grantedAtLaunch
    }
  }

  warmUp(point: Point, display: Display) {
    this.helper.warmUp()
    const identity = this.identifyWindows(point)
    if (!identity.blockedSelf && this.checkPermissions().accessibility) {
      void this.helper.request('warmUp', { point, display: display.bounds, ...identity })
    }
  }

  clearCache() {
    this.helper.clearCache()
  }

  readonly windowOnScreen = async (windowId: number) => {
    const result = await this.helper.request('windowOnScreen', { windowId, pid: process.pid })
    return ScreenSnapWindowOrderSchema.safeParse(result).data?.onScreen
  }

  async windowOrder(
    command: 'behindAnchor' | 'checkSelfAtCenter',
    display: Display,
    mainWindowId: number
  ) {
    const result = await this.helper.request(command, {
      ...this.identifyWindows(display.bounds),
      display: display.bounds,
      mainWindowId
    })
    return ScreenSnapWindowOrderSchema.safeParse(result).data
  }

  async activateBehindApp(pid: number, mainWindowId: number, display: Display) {
    await this.helper.request('activateBehindApp', { pid, mainWindowId, display: display.bounds })
  }

  watchDesktopClick(click: (point: Point) => void, unavailable: () => void) {
    // The panel itself must count as Cowoo, even when it floats over wallpaper.
    return this.helper.watchDesktopClick(
      { ownPids: this.excludedPids(), ignoreWindowIds: [] },
      click,
      unavailable
    )
  }

  private excludedPids() {
    return [...new Set([process.pid, ...app.getAppMetrics().map(({ pid }) => pid)])]
  }

  override async getAppIcon(pid: number) {
    const cached = this.icons.get(pid)
    if (cached) return cached
    const result = ScreenSnapIconResultSchema.safeParse(
      await this.helper.request('appIcon', { pid })
    )
    if (!result.success) return null
    const url = 'data:image/png;base64,' + result.data.image
    if (this.icons.size >= 64) this.icons.delete(this.icons.keys().next().value!)
    this.icons.set(pid, url)
    return url
  }

  override async hitTest(point: Point, display: Display, windowOnly = false) {
    const windows = this.identifyWindows(point)
    if (windows.blockedSelf) return { blockedSelf: true, candidates: [] }
    const permissions = this.checkPermissions()
    const parsed = ScreenSnapHitResultSchema.safeParse(
      await this.helper.request('hitTest', {
        point,
        display: display.bounds,
        ...windows,
        windowOnly: windowOnly || !permissions.accessibility,
        allowVision: canCaptureScreen(permissions)
      })
    )
    return parsed.data ?? { blockedSelf: false, candidates: [], unavailable: true }
  }

  override async extractContext(candidate: ScreenSnapCandidate, point: Point, display: Display) {
    if (!candidate.windowId || candidate.mode === 'region') return {}
    const visual = candidate.elementRole === 'VisualBlock' || !!candidate.visualFingerprint
    if (visual && !canCaptureScreen(this.checkPermissions())) return { targetGone: true }
    const data = await this.helper.request(
      'extract',
      {
        ...candidate,
        point,
        display: display.bounds,
        ...this.identifyWindows(point)
      },
      visual ? 4000 : undefined
    )
    const result = ScreenSnapExtractResultSchema.safeParse(data).data
    if (!result) return { targetGone: true }
    const { capture, ...context } = result
    return { ...context, capture: decodeCapture(capture) }
  }

  override async captureRegion(
    rect: ScreenSnapRect,
    display: Display,
    beforeFallback: () => Promise<void>
  ) {
    if (!canCaptureScreen(this.checkPermissions())) return
    const data = await this.helper.request(
      'capture',
      {
        rect,
        display: display.bounds,
        excludePids: this.excludedPids()
      },
      4000
    )
    const parsed = ScreenSnapImageResultSchema.safeParse(data)
    if (parsed.success) {
      const bytes = Buffer.from(parsed.data.image, 'base64')
      if (bytes.length > 0 && bytes.length < MAX_IMAGE_BYTES)
        return { bytes, mimeType: parsed.data.mimeType }
    }
    return super.captureRegion(rect, display, beforeFallback)
  }

  override dispose() {
    this.helper.dispose()
  }
}

export function createScreenInspector(identify: WindowIdentity): ScreenInspectorAdapter {
  return process.platform === 'darwin'
    ? new MacScreenInspector(identify)
    : new FallbackScreenInspector()
}
