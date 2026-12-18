import type { Display, Point } from 'electron'
import {
  ScreenSnapDisplayTracker,
  type ScreenSnapDisplaySource
} from './screen-snap-display-tracker.js'
import {
  screenToOverlay,
  type ScreenSnapCandidate,
  type ScreenSnapFocus,
  type ScreenSnapLock,
  type ScreenSnapRect,
  type ScreenSnapSessionState
} from '@cowoo/shared'
import { canCaptureScreen, type ScreenInspectorAdapter } from './screen-inspector.js'
import { sameScreenRect } from './screen-snap-geometry.js'
import type { CapturedSelection } from './capture-screen-snap-selection.js'
import {
  ScreenSnapSelectionResolver,
  type ResolvedScreenSnapSelection
} from './resolve-screen-snap-selection.js'
import {
  clearedScreenSnapSelection,
  closedScreenSnapState,
  initialScreenSnapState
} from './screen-snap-session-state.js'
import type { ScreenSnapWindows } from './screen-snap-native-window.js'
import { ScreenSnapHoverSampler } from './screen-snap-hover-sampler.js'
import { ScreenSnapMarqueeCapture } from './screen-snap-marquee-capture.js'
import type { PickerMainLink } from './screen-snap-main-link.js'
import { ScreenSnapStagedImage } from './screen-snap-staged-image.js'
import { ScreenSnapSubmission } from './screen-snap-submission.js'
import { marqueeTarget } from './screen-snap-marquee.js'

export class ScreenSnapController {
  private state: ScreenSnapSessionState
  private generation = 0
  private readonly display: ScreenSnapDisplayTracker
  private readonly submission = new ScreenSnapSubmission()
  private readonly stagedImage: ScreenSnapStagedImage
  private marquee?: { candidate: ScreenSnapCandidate; start: Point }
  private readonly resolver: ScreenSnapSelectionResolver
  private readonly sampler: ScreenSnapHoverSampler
  private readonly scroll: ScreenSnapMarqueeCapture
  private draft = false
  private preparing = false
  private fullscreenOrigin?: Display

  constructor(
    screen: ScreenSnapDisplaySource,
    private readonly inspector: ScreenInspectorAdapter,
    private readonly windows: ScreenSnapWindows,
    private readonly changed?: (state: ScreenSnapSessionState) => void,
    private readonly link?: PickerMainLink
  ) {
    this.state = initialScreenSnapState(inspector.checkPermissions())
    this.display = new ScreenSnapDisplayTracker(screen)
    this.sampler = new ScreenSnapHoverSampler(inspector, windows, this.display, () => {
      if (this.state.pointerOverSelf) this.update({ pointerOverSelf: false })
    })
    this.resolver = new ScreenSnapSelectionResolver(
      inspector,
      this.sampler,
      windows,
      () => this.state.permissions
    )
    this.stagedImage = new ScreenSnapStagedImage(inspector, this.sampler)
    this.scroll = new ScreenSnapMarqueeCapture(inspector.scroll, {
      getState: () => this.state,
      update: (patch) => this.update(patch),
      showPreview: (image) => this.windows.sendScrollPreview(image),
      startPassthrough: () => this.windows.setScrollMode(true),
      failCapture: () => this.failCapture(),
      completeCapture: (candidate, display, capture) =>
        this.completeCapture(candidate, display, capture)
    })
  }

  getState() {
    return this.state
  }

  update(patch: Partial<ScreenSnapSessionState>) {
    this.state = { ...this.state, ...patch }
    this.windows.send('cowoo:screen-snap-state', this.state)
    this.changed?.(this.state)
  }

  setDraftPresent(present: boolean) {
    this.draft = this.state.mode !== 'idle' && present
  }

  hasDraft() {
    return this.draft
  }

  toggle() {
    if (this.state.mode === 'idle') return this.pick()
    const reopen = !this.preparing && !this.windows.hasOpenPanel()
    this.close()
    if (reopen) this.pick()
  }

  private canPick() {
    return this.state.permissions.accessibility || canCaptureScreen(this.state.permissions)
  }

  clearHover = () => this.sampler.leave()

  syncOverlayBounds() {
    if (!this.isPicking() || !this.canPick()) return null
    this.sampler.checkPointer()
    const bounds = this.windows.getOverlayBounds()
    if (!sameScreenRect(bounds, this.state.overlayBounds)) {
      const sample = bounds && this.state.mode !== 'locked' && !this.state.marqueeState
      this.update({ overlayBounds: bounds, initialPoint: sample ? this.display.cursor : null })
    }
    return bounds
  }

  private isPicking() {
    return !this.state.submitting && ['picking', 'repicking', 'locked'].includes(this.state.mode)
  }

  private clearSelection() {
    ++this.generation
    this.display.stop()
    this.scroll.cancel()
    this.marquee = undefined
    this.preparing = false
    if (this.state.mode !== 'chatting') this.sampler.clear()
  }

  async pick(repick = ['chatting', 'repicking'].includes(this.state.mode), drawing = false) {
    if (this.state.submitting) return
    const permissions = this.inspector.checkPermissions()
    if (!permissions.platformSupported) return
    const opening = this.state.mode === 'idle'
    this.clearSelection()
    if (!repick) this.stagedImage.set()
    this.update({
      ...clearedScreenSnapSelection,
      mode: repick ? 'repicking' : 'picking',
      ...(!repick && { activeReplyId: null, selection: null, stage: null }),
      marqueeState: drawing ? { phase: 'drawing' } : null,
      scrollCaptureSupported: this.inspector.scroll?.supported(permissions) ?? false,
      permissions
    })
    const { cursor, display } = this.display.reset()
    if (opening && this.link) {
      const revision = this.generation
      const current = () => revision === this.generation
      this.preparing = true
      const full = await this.link.preparePicker(display, current).catch(() => false)
      if (!current()) return
      this.preparing = false
      this.fullscreenOrigin = full ? display : undefined
    }
    const enabled = this.canPick()
    if (enabled && !drawing) this.inspector.warmUp?.(cursor, display)
    this.windows.showPicker(display, cursor, enabled, repick)
    if (enabled) this.followDisplay()
  }

  private followDisplay() {
    this.display.follow(
      () => this.isPicking() && !this.state.busy && !this.marquee,
      () => this.syncOverlayBounds(),
      (next) => {
        this.sampler.clear()
        if (this.state.pointerOverSelf) this.update({ pointerOverSelf: false })
        this.windows.showOverlay(next)
        this.windows.send('cowoo:screen-snap-display', next.id)
      }
    )
  }

  async hover(point: Point) {
    if (this.state.busy || this.marquee) return null
    const bounds = this.syncOverlayBounds()
    if (!bounds) return null
    const revision = this.generation
    const hit = await this.sampler.sample(point, bounds, Boolean(this.state.marqueeState))
    if (revision !== this.generation || !hit) return null
    if (hit.blockedSelf !== this.state.pointerOverSelf)
      this.update({ pointerOverSelf: hit.blockedSelf })
    return hit
  }

  private async resolve(request: ScreenSnapLock, use: ResolvedScreenSnapSelection) {
    const display = this.display.current
    if (!display || !this.isPicking() || this.state.busy) return
    const bounds = this.syncOverlayBounds()
    if (!bounds) return
    const cursor = this.display.cursor
    if (!this.marquee && this.sampler.blocksSelection(request, bounds, cursor)) return
    const revision = ++this.generation
    const isCurrent = () => this.generation === revision
    this.update({ busy: true, issue: null })
    try {
      const result = await this.resolver.resolve(request, display, bounds, cursor)
      if (!isCurrent()) return
      if (result?.blockedSelf) this.update({ pointerOverSelf: true })
      else if (result?.candidate) await use(result.candidate, display, result.point, isCurrent)
      else if (result && !this.draft && !this.state.marqueeState && this.state.mode !== 'repicking')
        this.close()
    } catch {
      if (isCurrent()) this.failCapture()
    } finally {
      if (isCurrent()) {
        ++this.generation
        this.update({ busy: false })
      }
    }
  }

  async setMarqueeRect(region: ScreenSnapRect, start?: Point) {
    if (this.state.marqueeState?.phase === 'scrolling') return
    const origin = this.marquee?.start ?? start
    if (!origin) return
    return this.resolve({ region, start: origin }, (candidate, display) => {
      this.marquee = { candidate, start: origin }
      this.windows.avoidSelection(display, candidate.rect, this.state.mode === 'repicking')
      this.update({ marqueeState: marqueeTarget(candidate) })
    })
  }

  async confirmMarquee() {
    if (this.state.marqueeState?.phase !== 'adjusting') return
    const { rect } = this.state.marqueeState
    const bounds = this.state.overlayBounds
    if (bounds && this.marquee)
      return this.lock({ region: screenToOverlay(rect, bounds), start: this.marquee.start })
  }

  lock(request: ScreenSnapLock) {
    return this.resolve(request, async (candidate, display, point, isCurrent) => {
      const capture = await this.resolver.capture(candidate, point, display, isCurrent)
      if (!capture || !isCurrent()) return
      if ('issue' in capture) this.failCapture(capture.issue)
      else this.completeCapture(candidate, display, capture)
    })
  }

  private completeCapture(
    candidate: ScreenSnapCandidate,
    display: Display,
    capture: CapturedSelection
  ) {
    const repick = this.state.mode === 'repicking'
    this.clearSelection()
    this.stagedImage.set(capture.image)
    if (repick) this.windows.destroyOverlay()
    this.update({
      ...clearedScreenSnapSelection,
      mode: repick ? 'chatting' : 'locked',
      stage: { id: capture.id, context: capture.context, hasImage: Boolean(capture.image) },
      selection: { ...candidate, elementLabel: capture.context.elementLabel }
    })
    if (repick) this.windows.chat()
    else {
      this.windows.lock(display, candidate, this.display.cursor, this.draft)
      this.followDisplay()
    }
  }

  startScrollCapture() {
    return this.scroll.start(this.display.current, this.marquee?.candidate)
  }

  finishScrollCapture(allowPartial: boolean) {
    return this.scroll.finish(this.display.current, this.marquee?.candidate, allowPartial)
  }

  private failCapture(issue: ScreenSnapSessionState['issue'] = 'captureFailed') {
    this.cancelSelection()
    if (this.state.mode !== 'idle') this.update({ issue })
  }

  clearCapture() {
    if (this.state.mode === 'locked') this.cancel()
    else if (this.state.mode === 'chatting' && !this.state.submitting) {
      this.stagedImage.set()
      this.update({ stage: null, selection: null })
    }
  }

  getCapture(id: string) {
    return id === this.state.stage?.id ? this.stagedImage.get() : null
  }

  getAppIcon(id: string | number) {
    return this.stagedImage.appIcon(id, this.state.stage?.id, this.state.selection)
  }

  beginSubmit() {
    const { mode, busy, submitting, marqueeState } = this.state
    if (mode === 'idle' || mode === 'repicking' || busy || submitting || marqueeState) return null
    const id = ++this.generation
    this.submission.start(id, () => this.finishSubmit(id, false))
    this.windows.releaseOverlay()
    this.update({ submitting: id, overlayBounds: null })
    return id
  }

  readonly acceptSession = (id: number) => this.submission.accept(id)

  async finishSubmit(id: number, sent: boolean, target?: ScreenSnapFocus) {
    if (this.state.submitting !== id) return
    if (sent && target?.threadId && this.fullscreenOrigin && !this.state.stage && this.link) {
      const full = await this.link
        .isMainFullscreenActiveSpace(this.fullscreenOrigin)
        .catch(() => false)
      if (this.state.submitting !== id) return
      if (full) return this.link.openMainAndCloseMini(target)
    }
    this.submission.stop()
    if (sent) {
      this.draft = false
      return this.enterChat()
    }
    this.update({ submitting: null })
    if (this.canPick() && this.display.current && this.state.mode !== 'chatting')
      this.windows.showOverlay(this.display.current)
  }

  enterChat({ preserveStage = false, focus = true } = {}) {
    this.fullscreenOrigin = undefined
    this.releaseSelection()
    if (!preserveStage) this.stagedImage.set()
    this.update({
      ...clearedScreenSnapSelection,
      mode: 'chatting',
      submitting: null,
      ...(!preserveStage && { stage: null, selection: null })
    })
    this.windows.chat(focus)
  }

  private releaseSelection() {
    this.clearSelection()
    this.windows.destroyOverlay()
  }

  cancelSelection(interrupted = false) {
    if (!this.isPicking()) {
      if (this.state.overlayBounds) this.update({ overlayBounds: null })
      return
    }
    if (this.state.mode === 'repicking') return this.enterChat({ preserveStage: true })
    this.releaseSelection()
    this.update(clearedScreenSnapSelection)
    const { current, cursor } = this.display
    if (!current) return
    const { selection, mode } = this.state
    if (!interrupted && mode === 'locked' && selection) {
      this.windows.lock(current, selection, cursor, this.draft)
      return this.followDisplay()
    }
    this.windows.showPicker(current, cursor, false, false)
  }

  cancel() {
    if (this.state.mode === 'repicking' || this.state.marqueeState) this.cancelSelection()
    else if (this.state.mode === 'locked' && !this.state.submitting) this.pick(false)
    else if (this.state.mode !== 'chatting' || this.state.submitting) this.close()
  }

  close() {
    this.fullscreenOrigin = undefined
    this.draft = false
    this.windows.hide()
    this.releaseSelection()
    this.submission.stop()
    this.stagedImage.set()
    if (this.state.mode !== 'idle') this.update(closedScreenSnapState(this.state))
  }

  dispose() {
    this.close()
    this.inspector.dispose()
    this.windows.dispose()
  }
}
