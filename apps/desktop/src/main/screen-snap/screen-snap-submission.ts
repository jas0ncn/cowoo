const SUBMIT_TIMEOUT_MS = 30_000

export class ScreenSnapSubmission {
  private timer?: NodeJS.Timeout
  private acknowledgements = new Map<number, number>()

  start(id: number, onTimeout: () => void) {
    this.stop()
    const now = Date.now()
    for (const [pending, until] of this.acknowledgements) {
      if (now >= until) this.acknowledgements.delete(pending)
    }
    this.acknowledgements.set(id, now + SUBMIT_TIMEOUT_MS)
    this.timer = setTimeout(onTimeout, SUBMIT_TIMEOUT_MS)
  }

  stop() {
    clearTimeout(this.timer)
  }

  accept(id: number) {
    const until = this.acknowledgements.get(id)
    this.acknowledgements.delete(id)
    return until !== undefined && Date.now() < until
  }
}
