import type { ScreenSnapCandidate, ScreenSnapScrollSample } from '@cowoo/shared'
import type { Display } from 'electron'
import type { ScreenScrollInspector } from './screen-inspector.js'
import { withScreenSnapDeadline } from './screen-snap-deadline.js'

const FRAME_INTERVAL = 220
const FRAME_DEADLINE = 4000
const FINISH_DEADLINE = 8500

export class ScreenSnapScrollCapture {
  private active?: { step?: Promise<void>; timer?: NodeJS.Timeout; tick?: () => void }
  constructor(private readonly inspector?: ScreenScrollInspector) {}

  async start(
    candidate: ScreenSnapCandidate,
    display: Display,
    progress: (value: ScreenSnapScrollSample) => void,
    failed: () => void
  ) {
    this.cancel()
    const inspector = this.inspector
    if (!inspector) return false
    const active: NonNullable<ScreenSnapScrollCapture['active']> = {}
    this.active = active
    const initial = await withScreenSnapDeadline(
      inspector.start(candidate, display),
      FRAME_DEADLINE
    ).catch(() => undefined)
    if (this.active !== active) return false
    if (!initial) {
      this.cancel()
      return false
    }
    function report(value: ScreenSnapScrollSample) {
      progress(value)
      if (value.stopReason) clearInterval(active.timer)
    }
    active.tick = () => {
      if (this.active !== active || active.step) return
      active.step = withScreenSnapDeadline(inspector.step(), FRAME_DEADLINE)
        .then((value) => {
          if (this.active !== active) return
          if (value) report(value)
          else failed()
        })
        .catch(() => {
          if (this.active === active) failed()
        })
        .finally(() => {
          active.step = undefined
        })
    }
    active.timer = setInterval(active.tick, FRAME_INTERVAL)
    report(initial)
    return true
  }

  async finish(allowPartial = false) {
    const active = this.active
    if (!active || !this.inspector) return
    clearInterval(active.timer)
    let preserve = false
    try {
      await active.step
      if (this.active !== active) return
      const result = await withScreenSnapDeadline(
        this.inspector.finish(allowPartial),
        FINISH_DEADLINE
      )
      if (this.active !== active) return
      if (result && 'progress' in result) {
        preserve = true
        if (active.tick && !result.progress.stopReason)
          active.timer = setInterval(active.tick, FRAME_INTERVAL)
      }
      return result
    } finally {
      if (!preserve && this.active === active) this.cancel()
    }
  }

  cancel() {
    if (!this.active) return
    clearInterval(this.active.timer)
    this.active = undefined
    this.inspector?.cancel()
  }
}
