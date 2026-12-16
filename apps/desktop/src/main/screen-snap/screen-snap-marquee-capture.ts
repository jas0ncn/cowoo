import type { Display } from 'electron'
import type {
  ScreenSnapCandidate,
  ScreenSnapSessionState,
  ScreenSnapScrollPreview
} from '@cowoo/shared'
import type { ScreenScrollInspector } from './screen-inspector.js'
import type { CapturedSelection } from './capture-screen-snap-selection.js'
import { ScreenSnapScrollCapture } from './screen-snap-scroll-capture.js'
import { longCaptureStage } from './screen-snap-marquee.js'

interface MarqueeSession {
  getState(): ScreenSnapSessionState
  update(patch: Partial<ScreenSnapSessionState>): void
  startPassthrough(): void
  showPreview(image: ScreenSnapScrollPreview): void
  failCapture(): void
  completeCapture(
    candidate: ScreenSnapCandidate,
    display: Display,
    capture: CapturedSelection
  ): void
}

export class ScreenSnapMarqueeCapture {
  private generation = 0
  private readonly scroll: ScreenSnapScrollCapture

  constructor(
    inspector: ScreenScrollInspector | undefined,
    private readonly session: MarqueeSession
  ) {
    this.scroll = new ScreenSnapScrollCapture(inspector)
  }

  cancel() {
    ++this.generation
    this.scroll.cancel()
  }

  async start(display: Display | undefined, candidate?: ScreenSnapCandidate) {
    const state = this.session.getState().marqueeState
    if (
      !display ||
      state?.phase !== 'adjusting' ||
      !candidate?.windowId ||
      this.session.getState().busy ||
      !this.session.getState().scrollCaptureSupported
    )
      return
    const revision = ++this.generation
    this.session.update({ busy: true, issue: null })
    const started = await this.scroll.start(
      candidate,
      display,
      (value) => {
        if (this.generation !== revision) return
        const { preview, ...progress } = value
        this.session.startPassthrough()
        const finishing =
          this.session.getState().marqueeState?.phase === 'scrolling' &&
          this.session.getState().busy
        this.session.update({
          marqueeState: { ...state, ...progress, phase: 'scrolling' },
          busy: finishing
        })
        if (preview) this.session.showPreview(preview)
      },
      () => this.session.failCapture()
    )
    if (!started && this.generation === revision) this.session.failCapture()
  }

  async finish(
    display: Display | undefined,
    candidate: ScreenSnapCandidate | undefined,
    allowPartial: boolean
  ) {
    const { marqueeState, busy } = this.session.getState()
    if (!display || !candidate || marqueeState?.phase !== 'scrolling' || busy) return
    const revision = this.generation
    this.session.update({ busy: true })
    const result = await this.scroll
      .finish(allowPartial && !!marqueeState.alignmentPending)
      .catch(() => undefined)
    if (this.generation !== revision) return
    if (!result) this.session.failCapture()
    else if ('progress' in result)
      this.session.update({ marqueeState: { ...marqueeState, ...result.progress }, busy: false })
    else this.session.completeCapture(candidate, display, longCaptureStage(candidate, result))
  }
}
