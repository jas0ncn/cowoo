import { afterEach, expect, it, vi } from 'vitest'
import type { Display } from 'electron'
import type { ScreenSnapCandidate, ScreenSnapScrollProgress } from '@cowoo/shared'
import { ScreenSnapScrollCapture } from './screen-snap-scroll-capture.js'

const candidate: ScreenSnapCandidate = {
  mode: 'region',
  appName: 'Notes',
  rect: { x: 0, y: 0, width: 40, height: 40 }
}
const first: ScreenSnapScrollProgress = {
  screens: 1,
  stitchedHeightPx: 80,
  frameCount: 1,
  idleHint: false,
  stopReason: null
}

afterEach(() => vi.useRealTimers())

it('keeps one native sample in flight and discards it on cancel', async () => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<ScreenSnapScrollProgress>()
  const inspector = {
    supported: () => true,
    start: vi.fn(async () => first),
    step: vi.fn(() => pending.promise),
    finish: vi.fn(async () => undefined),
    cancel: vi.fn()
  }
  const session = new ScreenSnapScrollCapture(inspector)
  const progress = vi.fn()
  await session.start(candidate, {} as Display, progress, vi.fn())
  await vi.advanceTimersByTimeAsync(660)
  expect(inspector.step).toHaveBeenCalledOnce()
  session.cancel()
  pending.resolve({ ...first, frameCount: 2 })
  await vi.advanceTimersByTimeAsync(500)
  expect(progress).toHaveBeenCalledExactlyOnceWith(first)
  expect(inspector.cancel).toHaveBeenCalledOnce()
  expect(await session.finish()).toBeUndefined()
})

it('stops sampling at a hard limit while retaining the native buffer for Finish', async () => {
  vi.useFakeTimers()
  const stop = { ...first, stopReason: 'maxHeight' as const }
  const inspector = {
    supported: () => true,
    start: vi.fn(async () => first),
    step: vi.fn(async () => stop),
    finish: vi.fn(async () => undefined),
    cancel: vi.fn()
  }
  const session = new ScreenSnapScrollCapture(inspector)
  const progress = vi.fn()
  await session.start(candidate, {} as Display, progress, vi.fn())
  await vi.advanceTimersByTimeAsync(660)
  expect(inspector.step).toHaveBeenCalledOnce()
  expect(progress).toHaveBeenLastCalledWith(stop)
  expect(inspector.cancel).not.toHaveBeenCalled()
  await session.finish()
  expect(inspector.finish).toHaveBeenCalledOnce()
  expect(inspector.cancel).toHaveBeenCalledOnce()
})

it('keeps sampling an unmatched capture until the user recovers the overlap or chooses a partial export', async () => {
  vi.useFakeTimers()
  const progress = { ...first, alignmentPending: true }
  const inspector = {
    supported: () => true,
    start: vi.fn(async () => first),
    step: vi.fn(async () => progress),
    finish: vi.fn(async (allowPartial: boolean) =>
      allowPartial
        ? {
            width: 50,
            height: 80,
            frameCount: 1,
            screens: 1,
            mimeType: 'image/png' as const,
            bytes: Buffer.from('image')
          }
        : { progress }
    ),
    cancel: vi.fn()
  }
  const session = new ScreenSnapScrollCapture(inspector)
  const update = vi.fn()
  await session.start(candidate, {} as Display, update, vi.fn())
  await expect(session.finish()).resolves.toEqual({ progress })
  expect(inspector.cancel).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(230)
  expect(update).toHaveBeenLastCalledWith(progress)
  await expect(session.finish(true)).resolves.toHaveProperty('bytes')
  expect(inspector.finish.mock.calls).toEqual([[false], [true]])
  expect(inspector.cancel).toHaveBeenCalledOnce()
})
