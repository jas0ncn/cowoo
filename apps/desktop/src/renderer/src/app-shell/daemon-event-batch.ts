import type { DaemonWsEvent } from '@cowoo/shared'

// Chromium can suspend animation frames while the window is hidden.
const MAX_PENDING_EVENTS = 512
const FALLBACK_DELAY_MS = 250

export function createDaemonEventBatch(onBatch: (events: readonly DaemonWsEvent[]) => void) {
  let frame: number | undefined
  let timer: number | undefined
  let pending: DaemonWsEvent[] = []

  function cancel() {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    if (timer !== undefined) window.clearTimeout(timer)
    frame = timer = undefined
    pending = []
  }

  function flush() {
    const batch = pending
    cancel()
    if (batch.length) onBatch(batch)
  }

  function enqueue(event: DaemonWsEvent) {
    pending.push(event)
    if (pending.length >= MAX_PENDING_EVENTS) return flush()
    if (frame !== undefined) return
    frame = window.requestAnimationFrame(flush)
    timer = window.setTimeout(flush, FALLBACK_DELAY_MS)
  }

  return { enqueue, flush, cancel }
}
