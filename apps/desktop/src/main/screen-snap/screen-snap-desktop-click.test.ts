import { EventEmitter } from 'node:events'
import type { BrowserWindow, Point } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import type { ScreenSnapSessionState } from '@cowoo/shared'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import { ScreenSnapDesktopClick } from './screen-snap-desktop-click.js'

const { cursor } = vi.hoisted(() => ({ cursor: vi.fn(() => ({ x: 60, y: 50 })) }))
vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: cursor,
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 38, width: 1000, height: 800 } })
  }
}))

function setup() {
  const panel = Object.assign(new EventEmitter(), {
    isVisible: () => true,
    isDestroyed: () => false,
    isFocused: vi.fn(() => false),
    getBounds: () => ({ x: 200, y: 200, width: 100, height: 200 })
  })
  const state = { mode: 'chatting' } as ScreenSnapSessionState
  const session = { getState: () => state, hasDraft: vi.fn(() => false), close: vi.fn() }
  const off = vi.fn()
  const watch = vi.fn((_click: (point: Point) => void, _unavailable: () => void) => off)
  const hitTest = vi
    .fn<ScreenInspectorAdapter['hitTest']>()
    .mockResolvedValue({ candidates: [], blockedSelf: false })
  const clicks = new ScreenSnapDesktopClick(
    { watchDesktopClick: watch, hitTest } as unknown as ScreenInspectorAdapter,
    session
  )
  const sync = () => clicks.sync(panel as unknown as BrowserWindow)
  sync()
  const [click, unavailable] = watch.mock.calls[0]!
  return { sync, panel, watch, click, unavailable, off, state, session, hitTest }
}

afterEach(() => vi.useRealTimers())

it('observes only chat, ignores stale events, and ends the watch when returning to selection', () => {
  const { sync, watch, click, off, state, session } = setup()
  sync()
  expect(watch).toHaveBeenCalledOnce()
  state.mode = 'repicking'
  sync()
  expect(off).toHaveBeenCalledOnce()
  state.mode = 'chatting'
  sync()
  click(cursor())
  expect(session.close).not.toHaveBeenCalled()
  watch.mock.calls[1]![0](cursor())
  expect(session.close).toHaveBeenCalledOnce()
})

it('protects clicks in the panel, drafts, capture, and in-flight submissions', () => {
  const { click, state, session } = setup()
  click({ x: 210, y: 202 })
  session.hasDraft.mockReturnValueOnce(true)
  click(cursor())
  state.busy = true
  click(cursor())
  state.busy = false
  state.marqueeState = { phase: 'drawing' }
  click(cursor())
  state.marqueeState = null
  state.submitting = 2
  click(cursor())
  expect(session.close).not.toHaveBeenCalled()
  state.submitting = null
  click(cursor())
  expect(session.close).toHaveBeenCalledOnce()
})

it('only probes blur if monitoring fails, and never treats apps or helper failures as wallpaper', async () => {
  vi.useFakeTimers()
  const { panel, hitTest, session, unavailable } = setup()
  const blur = async () => {
    panel.emit('blur')
    await vi.advanceTimersByTimeAsync(81)
  }
  await blur()
  unavailable()
  cursor.mockReturnValueOnce({ x: 500, y: 12 })
  await blur()
  expect(hitTest).not.toHaveBeenCalled()
  hitTest
    .mockResolvedValueOnce({
      blockedSelf: false,
      candidates: [{ appName: 'Preview', mode: 'window', rect: panel.getBounds() }]
    })
    .mockResolvedValueOnce({ blockedSelf: true, candidates: [] })
    .mockResolvedValueOnce({ blockedSelf: false, unavailable: true, candidates: [] })
    .mockRejectedValueOnce(new Error('stopped'))
  for (let i = 0; i < 4; i++) await blur()
  expect(session.close).not.toHaveBeenCalled()
  await blur()
  expect(session.close).toHaveBeenCalledOnce()
})
