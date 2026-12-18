import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ScreenSnapSessionState } from '@cowoo/shared'
import { ScreenSnapHoverTap } from './screen-snap-hover-tap.js'

vi.mock('electron', () => ({
  screen: { getAllDisplays: () => [{ workArea: { x: -900, y: 37, width: 900, height: 600 } }] }
}))

const active = {
  permissions: { accessibility: true },
  mode: 'picking',
  submitting: null,
  marqueeState: null
} as ScreenSnapSessionState

const view = (x: number) =>
  Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    getBounds: vi.fn(() => ({ x, y: 37, width: 900, height: 600 })),
    setIgnoreMouseEvents: vi.fn(),
    webContents: { send: vi.fn(), sendInputEvent: vi.fn() }
  })

function fixture(available = true) {
  const panel = view(-600),
    overlay = view(-900),
    guide = view(-200)
  const client = {
    request: vi.fn(
      async (_command: string, _input: object, _timeout?: number): Promise<unknown> => ({
        active: available
      })
    ),
    dispose: vi.fn(),
    onTapEvent: undefined as ((data: Record<string, unknown>) => void) | undefined
  }
  const clearHover = vi.fn()
  const tap = new ScreenSnapHoverTap(
    { overlay: overlay as unknown as BrowserWindow, panel: panel as unknown as BrowserWindow },
    () => guide as unknown as BrowserWindow,
    clearHover,
    () => client
  )
  return { tap, client, panel, overlay, guide, clearHover }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('never starts without AX or before the overlay is ready', () => {
  const { tap, client } = fixture()
  tap.sync(active)
  tap.present(true, { ...active, permissions: { ...active.permissions, accessibility: false } })
  expect(client.request).not.toHaveBeenCalled()
})

it('arms only on success, refreshes exceptions and sends local pointer events to the overlay', async () => {
  const { tap, client, overlay, panel, guide } = fixture()
  tap.present(true, active)
  expect(overlay.setIgnoreMouseEvents).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(0)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
  expect(client.request.mock.calls[0]![1]).toMatchObject({
    passthroughRects: [panel.getBounds(), guide.getBounds()]
  })
  panel.getBounds.mockReturnValue({ ...panel.getBounds(), x: -340 })
  panel.emit('move')
  await vi.advanceTimersByTimeAsync(0)
  expect(client.request.mock.calls[1]![1]).toMatchObject({
    passthroughRects: [panel.getBounds(), guide.getBounds()]
  })
  const move = { watch: 1, x: -700, y: 240 }
  client.onTapEvent!({ ...move, event: 'tapPointer', phase: 'scroll', deltaY: -3 })
  expect(overlay.webContents.send).toHaveBeenCalledWith('cowoo:screen-snap-depth', -1)
  client.onTapEvent!({ ...move, event: 'tapHover' })
  expect(overlay.webContents.sendInputEvent).toHaveBeenLastCalledWith({
    type: 'mouseMove',
    x: 200,
    y: 203
  })
  for (const phase of ['down', 'drag', 'up'])
    client.onTapEvent!({ ...move, event: 'tapPointer', phase, x: phase === 'down' ? -700 : -650 })
  expect(overlay.webContents.sendInputEvent).toHaveBeenCalledTimes(4)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  expect(client.request).toHaveBeenLastCalledWith('hoverTap', { active: false, watch: 1 }, 250)
})

it('ignores a late acknowledgement after Escape releases the overlay', async () => {
  const { tap, client, overlay } = fixture()
  const pending = Promise.withResolvers<unknown>()
  client.request.mockReturnValueOnce(pending.promise)
  tap.present(true, active)
  tap.present(false, active)
  pending.resolve({ active: true })
  await vi.advanceTimersByTimeAsync(800)
  expect(overlay.setIgnoreMouseEvents).not.toHaveBeenCalledWith(true)
  expect(client.dispose).toHaveBeenCalledOnce()
})

it.each(['idle', 'chatting', 'marquee', 'close', 'disabled', 'permission loss', 'submit'] as const)(
  'restores normal routing on %s',
  async (reason) => {
    const { tap, client, overlay } = fixture()
    tap.present(true, active)
    await vi.advanceTimersByTimeAsync(0)
    const stale = client.onTapEvent!
    if (reason === 'disabled') stale({ event: 'hoverTapDisabled' })
    else if (reason === 'close') tap.present(false, active)
    else if (reason === 'marquee') tap.sync({ ...active, marqueeState: { phase: 'drawing' } })
    else if (reason === 'permission loss')
      tap.sync({ ...active, permissions: { ...active.permissions, accessibility: false } })
    else if (reason === 'submit') tap.sync({ ...active, submitting: 3 })
    else tap.sync({ ...active, mode: reason })
    stale({ event: 'tapHover', watch: 1, x: -800, y: 50 })
    await vi.advanceTimersByTimeAsync(900)
    expect(overlay.webContents.sendInputEvent).not.toHaveBeenCalled()
    expect(client.request).toHaveBeenCalledTimes(2)
    expect(client.dispose).toHaveBeenCalledOnce()
    expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  }
)

it('never makes a window transparent when the tap cannot be created', async () => {
  const { tap, client, overlay } = fixture(false)
  tap.present(true, active)
  await vi.advanceTimersByTimeAsync(500)
  expect(overlay.setIgnoreMouseEvents).not.toHaveBeenCalledWith(true)
  expect(client.dispose).toHaveBeenCalledOnce()
})

it.each(['picking', 'locked', 'repicking'] as const)(
  'protects the live panel in %s even before the helper catches up',
  async (mode) => {
    const { tap, client, panel, overlay, clearHover } = fixture()
    panel.getBounds.mockReturnValue({ x: -600, y: 37, width: 380, height: 108 })
    tap.present(true, { ...active, mode })
    await vi.advanceTimersByTimeAsync(0)
    const point = { watch: 1, x: -500, y: 165 }
    const emit = client.onTapEvent!
    emit({ ...point, event: 'tapHover' })
    expect(overlay.webContents.sendInputEvent).toHaveBeenCalledOnce()
    emit({ ...point, event: 'tapLeave', watch: 0 })
    expect(clearHover).not.toHaveBeenCalled()
    emit({ ...point, event: 'tapLeave' })
    expect(clearHover).toHaveBeenCalledOnce()
    const pending = Promise.withResolvers<unknown>()
    client.request.mockReturnValueOnce(pending.promise)
    panel.getBounds.mockReturnValue({ ...panel.getBounds(), height: 144 })
    panel.emit('resize')
    expect(client.request.mock.calls.at(-1)![1]).toMatchObject({
      passthroughRects: [panel.getBounds(), expect.anything()]
    })
    emit({ ...point, event: 'tapHover' })
    for (const phase of ['down', 'up', 'scroll'])
      emit({ ...point, event: 'tapPointer', phase, deltaY: 1 })
    expect(overlay.webContents.sendInputEvent).toHaveBeenCalledOnce()
    expect(overlay.webContents.send).not.toHaveBeenCalled()
    panel.getBounds.mockReturnValue({ ...panel.getBounds(), x: -850 })
    panel.emit('move')
    emit({ ...point, event: 'tapHover', x: -850, y: 37 })
    expect(overlay.webContents.sendInputEvent).toHaveBeenCalledOnce()
    pending.resolve({ active: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(client.request.mock.calls.at(-1)![1]).toMatchObject({
      passthroughRects: [panel.getBounds(), expect.anything()]
    })
    emit({ ...point, event: 'tapHover', x: -470 })
    expect(overlay.webContents.sendInputEvent).toHaveBeenCalledTimes(2)
    tap.present(false, active)
  }
)
