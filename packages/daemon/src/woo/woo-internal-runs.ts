import type { InternalWooRunResult } from './follow-ups/follow-up-reviewer.js'

const INTERNAL_TURN_TIMEOUT_MS = 5 * 60_000
type ResolveRun = (result: InternalWooRunResult) => void

export class WooInternalRuns {
  private readonly runs = new Map<
    string,
    { resolve: ResolveRun; notificationId: string; timer: NodeJS.Timeout; briefing?: string }
  >()

  track(messageId: string, notificationId: string, resolve: ResolveRun, abort: () => void) {
    const timer = setTimeout(() => {
      if (!this.runs.delete(messageId)) return
      resolve({ messageId, status: 'timeout', text: '' })
      abort()
    }, INTERNAL_TURN_TIMEOUT_MS)
    timer.unref()
    this.runs.set(messageId, { notificationId, resolve, timer })
  }

  readonly captureBriefing = (messageId: string, text: string) => {
    const run = this.runs.get(messageId)
    if (run) run.briefing = text.slice(0, 16000)
  }

  keys() {
    return this.runs.keys()
  }

  get(messageId: string) {
    return this.runs.get(messageId)
  }

  take(messageId: string) {
    const run = this.runs.get(messageId)
    if (run) {
      clearTimeout(run.timer)
      this.runs.delete(messageId)
    }
    return run
  }

  dispose() {
    for (const [messageId, run] of this.runs) {
      clearTimeout(run.timer)
      run.resolve({ messageId, status: 'aborted', text: '' })
    }
    this.runs.clear()
  }
}
