import { afterEach, expect, it, vi } from 'vitest'
import { createDaemonEventBatch } from './daemon-event-batch'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('drains stalled frames in order, cancels stale deliveries and discards on teardown', () => {
  vi.useFakeTimers()
  const frame = vi.fn(() => 1)
  vi.stubGlobal('window', {
    requestAnimationFrame: frame,
    cancelAnimationFrame: vi.fn(),
    setTimeout,
    clearTimeout
  })
  const receive = vi.fn()
  const batch = createDaemonEventBatch(receive)
  const events = Array.from({ length: 513 }, (_, i) => ({
    kind: 'daemon_ready' as const,
    version: String(i)
  }))
  events.forEach(batch.enqueue)
  expect(receive).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(250)
  expect(receive.mock.calls.flat(2)).toEqual(events)
  batch.enqueue(events[0]!)
  batch.cancel()
  vi.runAllTimers()
  expect(receive).toHaveBeenCalledTimes(2)
})
