import { afterEach, expect, it, vi } from 'vitest'
import { systemPreferences, type Display } from 'electron'
import {
  screenToOverlay,
  type ScreenSnapCandidate,
  type ScreenSnapPermissions
} from '@cowoo/shared'

vi.mock('electron', () => ({
  systemPreferences: {
    subscribeWorkspaceNotification: vi.fn(() => 73),
    unsubscribeWorkspaceNotification: vi.fn()
  }
}))

import { ScreenSnapController } from './screen-snap-controller.js'
import { watchSnapSpaces } from './screen-snap-space.js'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import type { ScreenSnapWindows } from './screen-snap-native-window.js'

const display = {
  id: 1,
  bounds: { x: -900, y: 0, width: 900, height: 600 },
  workArea: { x: -900, y: 24, width: 900, height: 576 }
} as Display
const cursor = { x: -800, y: 100 }
const candidate: ScreenSnapCandidate = {
  appName: 'Notes',
  mode: 'element',
  rect: { x: -840, y: 75, width: 200, height: 90 },
  windowId: 2,
  pid: 103
}
const permissions: ScreenSnapPermissions = {
  platformSupported: true,
  accessibility: true,
  screenRecording: true,
  screenRecordingRequiresRestart: false
}

function setup(
  bounds = display.bounds,
  link?: ConstructorParameters<typeof ScreenSnapController>[4]
) {
  const screen = { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: () => display }
  const inspector: ScreenInspectorAdapter = {
    checkPermissions: vi.fn(() => permissions),
    hitTest: vi.fn(async () => ({ candidates: [candidate], blockedSelf: false })),
    extractContext: vi.fn(async () => ({ visibleText: 'Selected text' })),
    scroll: {
      supported: vi.fn(() => true),
      start: vi.fn(async () => ({
        screens: 1,
        frameCount: 1,
        stitchedHeightPx: 80,
        stopReason: null,
        idleHint: false
      })),
      step: vi.fn(async () => ({
        screens: 2,
        frameCount: 2,
        stitchedHeightPx: 120,
        stopReason: null,
        idleHint: false
      })),
      finish: vi.fn(async () => ({
        width: 75,
        height: 120,
        screens: 2,
        frameCount: 2,
        mimeType: 'image/png' as const,
        bytes: Buffer.from('scroll')
      })),
      cancel: vi.fn()
    },
    captureRegion: vi.fn(async () => ({
      mimeType: 'image/png' as const,
      bytes: Buffer.from('image')
    })),
    getAppIcon: vi.fn(async () => null),
    dispose: vi.fn()
  }
  const getOverlayBounds = vi.fn(() => bounds)
  const windows: ScreenSnapWindows = {
    getOverlayBounds,
    getPanelBounds: vi.fn(() => null),
    hasOpenPanel: vi.fn(() => true),
    showPicker: vi.fn(() => {
      controller.syncOverlayBounds()
    }),
    showOverlay: vi.fn(() => {
      controller.syncOverlayBounds()
    }),
    lock: vi.fn(() => {
      controller.syncOverlayBounds()
    }),
    setScrollMode: vi.fn(),
    sendScrollPreview: vi.fn(),
    setScrollToolbarHover: vi.fn(),
    avoidSelection: vi.fn(),
    destroyOverlay: vi.fn(),
    chat: vi.fn(),
    hideForCapture: vi.fn(async () => {}),
    releaseOverlay: vi.fn(),
    hide: vi.fn(),
    send: vi.fn(),
    dispose: vi.fn()
  }
  const controller = new ScreenSnapController(screen, inspector, windows, undefined, link)
  return { controller, windows, inspector, getOverlayBounds, screen }
}

afterEach(() => vi.useRealTimers())

it('continues hover after lock and releases its capture on first Escape', async () => {
  vi.useFakeTimers()
  const { controller, windows, inspector } = setup()
  try {
    controller.pick()
    const sample = await controller.hover({ x: 100, y: 100 })
    expect(sample?.candidates).toEqual([candidate])
    expect(inspector.extractContext).not.toHaveBeenCalled()
    await controller.lock({ sample: sample?.id, depth: 0 })
    const stage = controller.getState().stage!
    expect(stage.context.visibleText).toBe('Selected text')
    expect(controller.getCapture(stage.id)?.base64).toBe(Buffer.from('image').toString('base64'))
    expect(windows.lock).toHaveBeenCalledWith(display, candidate, cursor, false)
    await vi.advanceTimersByTimeAsync(25)
    expect((await controller.hover({ x: 110, y: 110 }))?.candidates).toEqual([candidate])
    expect(inspector.hitTest).toHaveBeenCalledTimes(3)
    controller.cancel()
    expect(controller.getState().mode).toBe('picking')
    expect(controller.getCapture(stage.id)).toBeNull()
    controller.cancel()
    expect(controller.getState().mode).toBe('idle')
    expect(windows.hide).toHaveBeenCalledOnce()
  } finally {
    controller.dispose()
  }
})

it('drops a capture that completes after the selection was cancelled', async () => {
  const { controller, windows, inspector } = setup()
  try {
    const capture =
      Promise.withResolvers<Awaited<ReturnType<ScreenInspectorAdapter['captureRegion']>>>()
    vi.mocked(inspector.captureRegion).mockReturnValueOnce(capture.promise)
    controller.pick()
    const lock = controller.lock({})
    await vi.waitFor(() => expect(inspector.captureRegion).toHaveBeenCalled())
    controller.close()
    capture.resolve({ mimeType: 'image/png', bytes: Buffer.from('discarded') })
    await lock
    expect(controller.getState().stage).toBeNull()
    expect(controller.getState().mode).toBe('idle')
    expect(windows.lock).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
  }
})

it('releases the staged capture and exits overlay input when entering chat', async () => {
  const { controller, windows } = setup()
  try {
    controller.pick()
    await controller.lock({})
    const captureId = controller.getState().stage!.id
    const failed = controller.beginSubmit()!
    expect(failed).toBeGreaterThan(0)
    expect(windows.releaseOverlay).toHaveBeenCalledOnce()
    expect(controller.getCapture(captureId)).not.toBeNull()
    controller.finishSubmit(failed, false)
    expect(controller.getState().mode).toBe('locked')
    const sent = controller.beginSubmit()!
    controller.finishSubmit(sent, true)
    expect(controller.getState().mode).toBe('chatting')
    expect(controller.getCapture(captureId)).toBeNull()
    expect(windows.chat).toHaveBeenCalledOnce()
    controller.pick()
    expect(controller.getState().mode).toBe('repicking')
    controller.cancel()
    expect(controller.getState().mode).toBe('chatting')
    controller.close()
    expect(controller.getState().mode).toBe('idle')
  } finally {
    controller.dispose()
  }
})

const menuBarOverlay = { ...display.bounds, y: 37, height: 563 }

it('seeds a stationary hover only for a visible, unlocked smart picker', async () => {
  const { controller } = setup(menuBarOverlay)
  try {
    await controller.pick()
    expect(controller.getState().initialPoint).toEqual(cursor)
    const point = { x: cursor.x - menuBarOverlay.x, y: cursor.y - menuBarOverlay.y }
    const hover = await controller.hover(point)
    await controller.lock({ point, sample: hover?.id })
    expect(controller.getState().initialPoint).toBeNull()
    await controller.pick(false, true)
    expect(controller.getState().initialPoint).toBeNull()
    controller.close()
    expect(controller.getState().initialPoint).toBeNull()
    await controller.pick()
    controller.close()
    expect(controller.getState().initialPoint).toBeNull()
  } finally {
    controller.dispose()
  }
})

it('keeps the native pointer over the same action during the overlay opening animation', async () => {
  const { controller, inspector } = setup(menuBarOverlay)
  try {
    await controller.pick()
    await controller.hover({ x: 117.98, y: 72.74 })
    expect(inspector.hitTest).toHaveBeenCalledExactlyOnceWith(cursor, display, false)
  } finally {
    controller.dispose()
  }
})

it('translates hover, click and frame positions with the native overlay origin', async () => {
  const { controller, inspector } = setup(menuBarOverlay)
  const point = { x: 100, y: 63 }
  try {
    controller.pick()
    expect(controller.getState().overlayBounds).toEqual(menuBarOverlay)
    const hover = await controller.hover(point)
    expect(hover?.bounds).toEqual(menuBarOverlay)
    expect(inspector.hitTest).toHaveBeenCalledExactlyOnceWith(cursor, display, false)
    expect(screenToOverlay(hover!.candidates[0]!.rect, hover!.bounds)).toEqual({
      x: 60,
      y: 38,
      width: 200,
      height: 90
    })
    await controller.lock({ point, sample: hover?.id, depth: 0 })
    expect(inspector.extractContext).toHaveBeenCalledExactlyOnceWith(candidate, cursor, display)
    const state = controller.getState()
    expect(screenToOverlay(state.selection!.rect, state.overlayBounds!)).toEqual({
      x: 60,
      y: 38,
      width: 200,
      height: 90
    })
  } finally {
    controller.dispose()
  }
})

it('captures the exact marquee and clips pointer drags at the native frame', async () => {
  const { controller, inspector } = setup(menuBarOverlay)
  try {
    controller.pick()
    await controller.lock({ region: { x: 20, y: -5, width: 120, height: 60 } })
    const rect = { x: -880, y: 37, width: 120, height: 55 }
    expect(inspector.captureRegion).toHaveBeenCalledExactlyOnceWith(
      rect,
      display,
      expect.any(Function)
    )
    expect(screenToOverlay(controller.getState().selection!.rect, menuBarOverlay)).toEqual({
      x: 20,
      y: 0,
      width: 120,
      height: 55
    })
  } finally {
    controller.dispose()
  }
})

it('refreshes real bounds when the native overlay moves on the same display', async () => {
  vi.useFakeTimers()
  const { controller, inspector, getOverlayBounds } = setup(menuBarOverlay)
  try {
    controller.pick()
    getOverlayBounds.mockReturnValue(display.bounds)
    await vi.advanceTimersByTimeAsync(51)
    expect(controller.getState().overlayBounds).toEqual(display.bounds)

    getOverlayBounds.mockReturnValue(menuBarOverlay)
    await controller.lock({ point: { x: 100, y: 63 } })
    expect(inspector.hitTest).toHaveBeenCalledExactlyOnceWith(cursor, display, false)
    expect(controller.getState().overlayBounds).toEqual(menuBarOverlay)
  } finally {
    controller.dispose()
  }
})

it('does not carry a hover label into a lock when native extraction redacts it', async () => {
  const { controller, inspector } = setup()
  try {
    vi.mocked(inspector.hitTest).mockResolvedValueOnce({
      blockedSelf: false,
      candidates: [{ ...candidate, elementLabel: 'Hover preview' }]
    })
    vi.mocked(inspector.extractContext).mockResolvedValueOnce({ redactedSensitive: true })
    controller.pick()
    const hover = await controller.hover({ x: 100, y: 100 })
    expect(hover?.candidates[0]?.elementLabel).toBe('Hover preview')
    await controller.lock({ sample: hover?.id })
    expect(controller.getState().stage?.context.redactedSensitive).toBe(true)
    expect(controller.getState().stage?.context.elementLabel).toBeUndefined()
    expect(controller.getState().selection?.elementLabel).toBeUndefined()
  } finally {
    controller.dispose()
  }
})

it('blocks a click and a marquee that starts over Cowoo and recovers on an external window', async () => {
  vi.useFakeTimers()
  const { controller, inspector } = setup(menuBarOverlay)
  const origin = { x: 100, y: 63 }
  const blocked = { candidates: [], blockedSelf: true }
  try {
    controller.pick()
    vi.mocked(inspector.hitTest).mockResolvedValueOnce(blocked)
    expect((await controller.hover(origin))?.blockedSelf).toBe(true)
    expect(controller.getState().pointerOverSelf).toBe(true)
    vi.mocked(inspector.hitTest).mockResolvedValueOnce(blocked)
    await controller.lock({ point: origin })
    vi.mocked(inspector.hitTest).mockResolvedValueOnce(blocked)
    await controller.lock({
      point: { x: 200, y: 160 },
      start: origin,
      region: { ...origin, width: 100, height: 97 }
    })
    expect(inspector.captureRegion).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(34)
    const item = await controller.hover(origin)
    expect(item?.blockedSelf).toBe(false)
    expect(controller.getState().pointerOverSelf).toBe(false)
    await controller.lock({ sample: item?.id })
    expect(controller.getState().mode).toBe('locked')
  } finally {
    controller.dispose()
  }
})

it('locks the recommended semantic depth when no depth was explicitly chosen', async () => {
  const { controller, inspector } = setup()
  const row = { ...candidate, rect: { x: -870, y: 73, width: 550, height: 93 } }
  vi.mocked(inspector.hitTest).mockResolvedValue({
    blockedSelf: false,
    candidates: [candidate, row],
    defaultIndex: 1
  })
  try {
    controller.pick()
    const sample = await controller.hover({ x: 100, y: 100 })
    expect(sample?.defaultIndex).toBe(1)
    await controller.lock({ sample: sample?.id })
    expect(inspector.extractContext).toHaveBeenCalledWith(row, cursor, display)
  } finally {
    controller.dispose()
  }
})

it.each([
  ['VisualBlock', true],
  ['VisualBlock', false],
  ['VisualBubble', true],
  ['VisualRow', false]
] as const)(
  'uses only the revalidated %s frame after an expired hover (valid: %s)',
  async (elementRole, valid) => {
    vi.useFakeTimers()
    const { controller, inspector } = setup()
    const visual = { ...candidate, elementRole, visualFingerprint: 'A'.repeat(44) }
    const bytes = Buffer.from('validated visual frame')
    vi.mocked(inspector.hitTest).mockResolvedValue({ blockedSelf: false, candidates: [visual] })
    vi.mocked(inspector.extractContext).mockResolvedValue(
      valid ? { capture: { mimeType: 'image/png', bytes } } : { targetGone: true }
    )
    try {
      controller.pick()
      const sample = await controller.hover({ x: 100, y: 100 })
      await vi.advanceTimersByTimeAsync(3000)
      await controller.lock({ sample: sample?.id })
      expect(inspector.extractContext).toHaveBeenCalledExactlyOnceWith(visual, cursor, display)
      expect(inspector.captureRegion).not.toHaveBeenCalled()
      const state = controller.getState()
      if (valid) {
        expect(state.mode).toBe('locked')
        expect(controller.getCapture(state.stage!.id)?.base64).toBe(bytes.toString('base64'))
        expect(state.stage?.context).not.toHaveProperty('visualFingerprint')
      } else {
        expect(state.mode).toBe('picking')
        expect(state.stage).toBeNull()
        expect(state.issue).toBe('targetGone')
      }
    } finally {
      controller.dispose()
    }
  }
)

it('clears a stalled capture and ignores its delayed callback after reopening', async () => {
  vi.useFakeTimers()
  const { controller, windows, inspector } = setup()
  const capture = Promise.withResolvers<undefined>()
  let fallback: (() => Promise<void>) | undefined
  vi.mocked(inspector.captureRegion).mockImplementationOnce((_rect, _display, hide) => {
    fallback = hide
    return capture.promise
  })
  try {
    controller.pick()
    const lock = controller.lock({})
    await vi.advanceTimersByTimeAsync(10_001)
    await lock
    expect(controller.getState()).toMatchObject({ busy: false, issue: 'captureFailed' })
    controller.close()
    controller.pick()
    await expect(fallback?.()).rejects.toThrow()
    capture.resolve(undefined)
    expect(windows.hideForCapture).not.toHaveBeenCalled()
    expect(controller.getState()).toMatchObject({ mode: 'picking', busy: false, issue: null })
  } finally {
    controller.dispose()
  }
})

it('lets a user close during submit and rejects the old completion after reopening', () => {
  const { controller } = setup()
  try {
    controller.pick()
    const first = controller.beginSubmit()!
    expect(first).toBeGreaterThan(0)
    controller.close()
    expect(controller.getState()).toMatchObject({ mode: 'idle', submitting: null })
    controller.pick()
    const second = controller.beginSubmit()!
    controller.finishSubmit(first, true)
    expect(controller.getState()).toMatchObject({ mode: 'picking', submitting: second })
    controller.finishSubmit(second, true)
    expect(controller.getState()).toMatchObject({ mode: 'chatting', submitting: null })
    controller.close()
    controller.pick()
    expect(controller.getState()).toMatchObject({ mode: 'picking', submitting: null })
  } finally {
    controller.dispose()
  }
})

it('times out submission even when the panel never reports completion', async () => {
  vi.useFakeTimers()
  const { controller } = setup()
  try {
    controller.pick()
    const stalled = controller.beginSubmit()!
    await vi.advanceTimersByTimeAsync(30_001)
    expect(controller.getState()).toMatchObject({ mode: 'picking', submitting: null })
    controller.finishSubmit(stalled, true)
    expect(controller.getState().mode).toBe('picking')
  } finally {
    controller.dispose()
  }
})

const dragStart = { x: 100, y: 100 }
const dragBox = { x: 100, y: 100, width: 100, height: 80 }

function watchSpaces(controller: ScreenSnapController) {
  const subscribe = vi.mocked(systemPreferences.subscribeWorkspaceNotification)
  subscribe.mockClear()
  const stop = watchSnapSpaces(controller, 'darwin')
  const [name, notify] = subscribe.mock.calls[0]!
  expect(subscribe).toHaveBeenCalledOnce()
  expect(name).toBe('NSWorkspaceActiveSpaceDidChangeNotification')
  return { stop, change: () => notify(name!, {}, '') }
}

it.each(['picking', 'locked', 'drawing', 'adjusting', 'scrolling', 'submitting'])(
  'clears %s on a Space change and never restores it on return',
  async (phase) => {
    const { controller, inspector, windows } = setup()
    const { change, stop } = watchSpaces(controller)
    try {
      await controller.pick(false, phase === 'drawing')
      if (phase === 'locked' || phase === 'submitting') await controller.lock({})
      if (phase === 'adjusting' || phase === 'scrolling')
        await controller.setMarqueeRect(dragBox, dragStart)
      if (phase === 'scrolling') await controller.startScrollCapture()
      const stage = controller.getState().stage
      const request = phase === 'submitting' ? controller.beginSubmit() : null
      change()
      expect(controller.getState()).toMatchObject({
        mode: 'idle',
        stage: null,
        selection: null,
        marqueeState: null,
        overlayBounds: null
      })
      if (stage) expect(controller.getCapture(stage.id)).toBeNull()
      if (phase === 'scrolling') expect(inspector.scroll!.cancel).toHaveBeenCalledOnce()
      if (request) {
        expect(controller.acceptSession(request)).toBe(true)
        await controller.finishSubmit(request, true)
      }
      expect(await controller.hover(dragStart)).toBeNull()
      change()
      expect(windows.hide).toHaveBeenCalledOnce()
      expect(windows.destroyOverlay).toHaveBeenCalledOnce()
      expect(controller.getState().mode).toBe('idle')
      await controller.toggle()
      expect(controller.getState()).toMatchObject({ mode: 'picking', selection: null })
    } finally {
      stop()
      expect(systemPreferences.unsubscribeWorkspaceNotification).toHaveBeenCalledWith(73)
      controller.dispose()
    }
  }
)

it('keeps the active conversation and returns from a repick without taking focus on the new Space', async () => {
  const { controller, windows, inspector } = setup()
  const { change, stop } = watchSpaces(controller)
  try {
    controller.enterChat()
    await controller.pick()
    await controller.lock({})
    const chat = controller.getState()
    controller.setDraftPresent(true)
    change()
    expect(controller.getState()).toBe(chat)
    await controller.pick(true, true)
    await controller.setMarqueeRect(dragBox, dragStart)
    await controller.startScrollCapture()
    change()
    expect(inspector.scroll!.cancel).toHaveBeenCalledOnce()
    expect(windows.hide).not.toHaveBeenCalled()
    expect(windows.chat).toHaveBeenLastCalledWith(false)
    expect(controller.getState()).toMatchObject({
      mode: 'chatting',
      stage: chat.stage,
      overlayBounds: null,
      marqueeState: null
    })
    expect(controller.getCapture(chat.stage!.id)).not.toBeNull()
    expect(controller.hasDraft()).toBe(true)
  } finally {
    stop()
    controller.dispose()
  }
})

it('ignores an old hit test that completes after a Space change and a new shortcut', async () => {
  const { controller, windows, inspector } = setup()
  const { change, stop } = watchSpaces(controller)
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof inspector.hitTest>>>()
  try {
    await controller.pick()
    vi.mocked(inspector.hitTest).mockReturnValueOnce(pending.promise)
    const locking = controller.lock({})
    expect(controller.getState().busy).toBe(true)
    change()
    await controller.toggle()
    pending.resolve({ candidates: [candidate], blockedSelf: false })
    await locking
    expect(windows.lock).not.toHaveBeenCalled()
    expect(controller.getState()).toMatchObject({ mode: 'picking', busy: false, stage: null })
  } finally {
    stop()
    controller.dispose()
  }
})

it('does not subscribe to macOS notifications on other platforms', () => {
  const subscribe = vi.mocked(systemPreferences.subscribeWorkspaceNotification)
  subscribe.mockClear()
  const { controller } = setup()
  watchSnapSpaces(controller, 'win32')()
  expect(subscribe).not.toHaveBeenCalled()
  controller.dispose()
})

it.each([
  'picking',
  'locked',
  'chatting',
  'repicking',
  'drawing',
  'adjusting',
  'scrolling',
  'submitting'
])('toggles %s back to idle and reopens a clean picker', async (phase) => {
  const { controller, windows, inspector } = setup()
  try {
    controller.toggle()
    if (['chatting', 'repicking'].includes(phase)) controller.enterChat()
    if (phase === 'repicking') controller.pick()
    if (phase === 'locked') await controller.lock({})
    if (phase === 'drawing') controller.pick(false, true)
    if (['adjusting', 'scrolling'].includes(phase))
      await controller.setMarqueeRect(dragBox, dragStart)
    if (phase === 'scrolling') await controller.startScrollCapture()
    const request = phase === 'submitting' ? controller.beginSubmit() : null

    controller.toggle()
    expect(controller.getState()).toMatchObject({ mode: 'idle', marqueeState: null, stage: null })
    expect(windows.destroyOverlay).toHaveBeenCalled()
    if (phase === 'scrolling') expect(inspector.scroll!.cancel).toHaveBeenCalledOnce()
    if (request) {
      // A POST already accepted by the daemon can still register its background reply.
      expect(controller.acceptSession(request)).toBe(true)
      controller.finishSubmit(request, true)
      expect(controller.getState().mode).toBe('idle')
    }
    controller.toggle()
    expect(controller.getState().mode).toBe('picking')
  } finally {
    controller.dispose()
  }
})

it('returns directly to chat after snapping and preserves the attachment when a later marquee is cancelled', async () => {
  const { controller, windows } = setup()
  try {
    controller.pick()
    controller.enterChat()
    controller.pick()
    await controller.lock({})
    const stage = controller.getState().stage
    expect(stage).not.toBeNull()
    expect(controller.getState().mode).toBe('chatting')
    expect(windows.destroyOverlay).toHaveBeenCalledTimes(2)
    controller.pick(true, true)
    await controller.setMarqueeRect(dragBox, dragStart)
    expect(controller.getState().marqueeState?.phase).toBe('adjusting')
    controller.cancel()
    expect(controller.getState()).toMatchObject({ mode: 'chatting', stage })
    expect(controller.getCapture(stage!.id)).not.toBeNull()
  } finally {
    controller.dispose()
  }
})

it.each([false, true])(
  'finishes a long capture into the original mode (from chat: %s)',
  async (repick) => {
    const { controller, windows, inspector } = setup()
    try {
      controller.pick()
      if (repick) controller.enterChat()
      controller.pick(repick, true)
      await controller.setMarqueeRect(dragBox, dragStart)
      await controller.startScrollCapture()
      expect(windows.setScrollMode).toHaveBeenCalledWith(true)
      await controller.finishScrollCapture(false)
      const state = controller.getState()
      expect(state.mode).toBe(repick ? 'chatting' : 'locked')
      expect(state.marqueeState).toBeNull()
      expect(state.stage?.context).toMatchObject({
        scrollCapture: { screens: 2, frameCount: 2 },
        bounds: { width: 75, height: 120 }
      })
      expect(inspector.scroll!.cancel).toHaveBeenCalledOnce()
    } finally {
      controller.dispose()
    }
  }
)

it('reopens immediately when a logically open conversation window has disappeared', () => {
  const { controller, windows } = setup()
  try {
    controller.toggle()
    const id = controller.beginSubmit()!
    controller.finishSubmit(id, true)
    expect(controller.getState().mode).toBe('chatting')
    vi.mocked(windows.hasOpenPanel).mockReturnValue(false)
    controller.toggle()
    expect(controller.getState().mode).toBe('picking')
    expect(windows.showPicker).toHaveBeenCalledTimes(2)
  } finally {
    controller.dispose()
  }
})

it('keeps a pending send alive when the overlay fails after send has started', async () => {
  const { controller, windows } = setup()
  try {
    controller.pick()
    await controller.lock({})
    const submitId = controller.beginSubmit()!
    controller.cancelSelection()
    expect(controller.getState()).toMatchObject({ mode: 'locked', submitting: submitId })
    controller.finishSubmit(submitId, true)
    expect(controller.getState()).toMatchObject({ mode: 'chatting', submitting: null })
    expect(windows.chat).toHaveBeenCalledOnce()
    expect(windows.hide).not.toHaveBeenCalled()
  } finally {
    controller.dispose()
  }
})

it.each(['picking', 'locked'] as const)(
  'only a confirmed desktop click without a draft dismisses %s',
  async (mode) => {
    const { controller, inspector } = setup()
    try {
      await controller.pick()
      if (mode === 'locked') await controller.lock({})
      const stage = controller.getState().stage
      const blank = { candidates: [], blockedSelf: false }
      vi.mocked(inspector.hitTest)
        .mockResolvedValueOnce({ ...blank, unavailable: true })
        .mockResolvedValueOnce({ ...blank, blockedSelf: true })
        .mockResolvedValue(blank)
      await controller.lock({})
      expect(controller.getState().mode).toBe(mode)
      await controller.lock({})
      expect(controller.getState()).toMatchObject({ mode, pointerOverSelf: true, stage })
      controller.setDraftPresent(true)
      await controller.lock({})
      expect(controller.getState()).toMatchObject({ mode, stage })
      controller.setDraftPresent(false)
      await controller.lock({})
      expect(controller.getState()).toMatchObject({ mode: 'idle', stage: null })
    } finally {
      controller.dispose()
    }
  }
)

it('replaces the locked image while retaining the draft and supports a subsequent marquee', async () => {
  const { controller, inspector, windows } = setup()
  try {
    await controller.pick()
    await controller.lock({})
    controller.setDraftPresent(true)
    const old = controller.getState().stage!
    const next = { ...candidate, windowId: 21, appName: 'Calendar' }
    vi.mocked(inspector.hitTest).mockResolvedValue({ blockedSelf: false, candidates: [next] })
    await controller.lock({})
    expect(windows.lock).toHaveBeenLastCalledWith(display, next, cursor, true)
    expect(controller.getState().stage?.context.appName).toBe('Calendar')
    expect(controller.getCapture(old.id)).toBeNull()
    expect(controller.hasDraft()).toBe(true)
    await controller.setMarqueeRect(dragBox, dragStart)
    expect(controller.getState().marqueeState?.phase).toBe('adjusting')
    await controller.confirmMarquee()
    expect(controller.getState().selection?.mode).toBe('region')
    expect(controller.hasDraft()).toBe(true)
    controller.close()
    expect(controller.hasDraft()).toBe(false)
  } finally {
    controller.dispose()
  }
})

it('moves the locked overlay with the cursor and preserves its original selection', async () => {
  vi.useFakeTimers()
  const { controller, windows, screen } = setup()
  try {
    await controller.pick()
    await controller.lock({})
    const other = { ...display, id: 2, bounds: { ...display.bounds, x: 0 } }
    screen.getDisplayNearestPoint = () => other
    await vi.advanceTimersByTimeAsync(51)
    expect(windows.showOverlay).toHaveBeenCalledWith(other)
    expect(controller.getState().selection?.rect).toEqual(candidate.rect)
  } finally {
    controller.dispose()
  }
})

it.each([
  { full: true, attached: false, land: true },
  { full: false, attached: false, land: false },
  { full: true, attached: true, land: false }
])(
  'rechecks fullscreen before landing a send ($full, attachment $attached)',
  async ({ full, attached, land }) => {
    const target = { projectId: 'project', threadId: 'thread' }
    const link = {
      preparePicker: vi.fn(async () => true),
      isMainFullscreenActiveSpace: vi.fn(async () => full),
      openMainAndCloseMini: vi.fn(() => controller.close())
    }
    const { controller, windows } = setup(display.bounds, link)
    try {
      await controller.pick()
      if (attached) await controller.lock({})
      await controller.finishSubmit(controller.beginSubmit()!, true, target)
      expect(controller.getState().mode).toBe(land ? 'idle' : 'chatting')
      if (land) expect(link.openMainAndCloseMini).toHaveBeenCalledWith(target)
      expect(windows.chat).toHaveBeenCalledTimes(land ? 0 : 1)
    } finally {
      controller.dispose()
    }
  }
)

it('cancels pending lowering on a second shortcut and rejects an obsolete fullscreen return', async () => {
  const pending = Promise.withResolvers<boolean>()
  const check = Promise.withResolvers<boolean>()
  const link = {
    preparePicker: vi.fn(() => pending.promise),
    isMainFullscreenActiveSpace: vi.fn(() => check.promise),
    openMainAndCloseMini: vi.fn()
  }
  const { controller, windows } = setup(display.bounds, link)
  vi.mocked(windows.hasOpenPanel).mockReturnValue(false)
  try {
    const start = controller.toggle()
    controller.toggle()
    pending.resolve(true)
    await start
    expect(windows.showPicker).not.toHaveBeenCalled()
    expect(controller.getState().mode).toBe('idle')
    await controller.toggle()
    const end = controller.finishSubmit(controller.beginSubmit()!, true, { threadId: 'old' })
    controller.close()
    await controller.toggle()
    check.resolve(true)
    await end
    expect(link.openMainAndCloseMini).not.toHaveBeenCalled()
    expect(controller.getState().mode).toBe('picking')
  } finally {
    controller.dispose()
  }
})

it('keeps the prior lock and recent conversation after a failed switch and close', async () => {
  const { controller, inspector, windows } = setup()
  try {
    await controller.pick()
    await controller.lock({})
    const { stage, selection } = controller.getState()
    controller.setDraftPresent(true)
    vi.mocked(inspector.extractContext).mockResolvedValueOnce({ targetGone: true })
    await controller.lock({})
    expect(controller.getState()).toMatchObject({
      mode: 'locked',
      stage,
      selection,
      issue: 'targetGone',
      busy: false
    })
    expect(windows.lock).toHaveBeenCalledTimes(2)
    expect(controller.hasDraft()).toBe(true)
    const recentSessions = [
      {
        projectId: 'p',
        threadId: 't',
        agentId: 'a',
        agentName: 'Agent',
        agentScope: 'project' as const,
        status: 'working' as const,
        unreadCount: 0,
        updatedAt: Date.now()
      }
    ]
    controller.update({ recentSessions })
    controller.close()
    expect(controller.getState()).toMatchObject({ mode: 'idle', recentSessions })
    expect(controller.hasDraft()).toBe(false)
  } finally {
    controller.dispose()
  }
})

it('keeps scroll thumbnails out of shared state and ignores late samples after cancellation', async () => {
  vi.useFakeTimers()
  const { controller, inspector, windows } = setup()
  const preview = { width: 128, height: 160, jpeg: '/9j/AA==' }
  const progress = {
    screens: 1,
    frameCount: 1,
    stitchedHeightPx: 320,
    stopReason: null,
    idleHint: false
  }
  const late = Promise.withResolvers<typeof progress & { preview: typeof preview }>()
  vi.mocked(inspector.scroll!.start).mockResolvedValueOnce({ ...progress, preview })
  vi.mocked(inspector.scroll!.step)
    .mockResolvedValueOnce(progress)
    .mockReturnValueOnce(late.promise)
  try {
    await controller.pick(false, true)
    await controller.setMarqueeRect(dragBox, dragStart)
    await controller.startScrollCapture()
    await vi.advanceTimersByTimeAsync(450)
    expect(windows.sendScrollPreview).toHaveBeenCalledExactlyOnceWith(preview)
    expect(controller.getState().marqueeState).not.toHaveProperty('preview')
    expect(JSON.stringify(vi.mocked(windows.send).mock.calls)).not.toContain(preview.jpeg)
    controller.cancel()
    late.resolve({ ...progress, frameCount: 2, preview })
    await vi.advanceTimersByTimeAsync(500)
    expect(windows.sendScrollPreview).toHaveBeenCalledOnce()
    expect(controller.getState().marqueeState).toBeNull()
  } finally {
    controller.dispose()
  }
})

it('discards pending hover results when reopening the picker at the same point', async () => {
  const { controller, inspector } = setup()
  try {
    const pending = Promise.withResolvers<Awaited<ReturnType<ScreenInspectorAdapter['hitTest']>>>()
    vi.mocked(inspector.hitTest).mockReturnValueOnce(pending.promise)
    inspector.clearCache = vi.fn()
    await controller.pick()
    controller.setDraftPresent(true)
    const first = controller.hover({ x: 100, y: 100 })
    controller.close()
    await controller.pick()
    const next = await controller.hover({ x: 100, y: 100 })
    pending.resolve({ blockedSelf: false, candidates: [] })
    expect(await first).toBeNull()
    expect(next?.candidates).toEqual([candidate])
    expect(controller.hasDraft()).toBe(false)
    expect(inspector.clearCache).toHaveBeenCalled()
  } finally {
    controller.dispose()
  }
})

it('keeps a locked selection when the panel covers a preview or receives a click', async () => {
  vi.useFakeTimers()
  const { controller, windows, inspector } = setup({ ...display.bounds, y: 37 })
  const point = { x: 100, y: 63 }
  await controller.pick()
  await controller.lock({ point })
  const { stage, selection } = controller.getState()
  expect(stage).toBeTruthy()
  const sample = await controller.hover(point)
  expect(sample).toBeTruthy()
  vi.mocked(inspector.hitTest).mockClear()
  vi.mocked(windows.getPanelBounds).mockReturnValue({ ...cursor, width: 380, height: 144 })
  await vi.advanceTimersByTimeAsync(150)
  expect(
    vi
      .mocked(windows.send)
      .mock.calls.filter(([channel]) => channel === 'cowoo:screen-snap-hover-clear')
  ).toHaveLength(1)
  expect(await controller.hover({ ...point, x: 99 })).toBeNull()
  await controller.lock({ point, sample: sample!.id })
  await controller.lock({ point: { ...point, x: 99 } })
  expect(inspector.hitTest).not.toHaveBeenCalled()
  expect(controller.getState()).toMatchObject({ mode: 'locked', stage, selection, busy: false })
  expect(windows.hide).not.toHaveBeenCalled()
  vi.mocked(windows.getPanelBounds).mockReturnValue(null)
  expect(await controller.hover(point)).toBeTruthy()
  controller.dispose()
})

it.each(['enter', 'leave'] as const)(
  'discards a late hit on panel %s without restoring a stale preview',
  async (action) => {
    const { controller, windows, inspector } = setup()
    await controller.pick()
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof inspector.hitTest>>>()
    vi.mocked(inspector.hitTest).mockReturnValueOnce(pending.promise)
    const hover = controller.hover({ x: 100, y: 100 })
    if (action === 'enter')
      vi.mocked(windows.getPanelBounds).mockReturnValue({ ...cursor, width: 500, height: 108 })
    else controller.clearHover()
    pending.resolve({ candidates: [candidate], blockedSelf: true })
    expect(await hover).toBeNull()
    expect(windows.send).toHaveBeenCalledWith('cowoo:screen-snap-hover-clear', undefined)
    expect(controller.getState().pointerOverSelf).toBeFalsy()
    controller.dispose()
  }
)

it('rejects stale panel points and drag origins even when the live cursor is outside', async () => {
  const { controller, windows, inspector } = setup()
  await controller.pick(true)
  vi.mocked(windows.getPanelBounds).mockReturnValue({
    ...cursor,
    x: cursor.x + 1,
    width: 380,
    height: 144
  })
  const point = { x: 101, y: 100 }
  expect(await controller.hover(point)).toBeNull()
  await controller.lock({ point })
  await controller.setMarqueeRect({ ...point, width: 20, height: 30 }, point)
  expect(inspector.hitTest).not.toHaveBeenCalled()
  expect(controller.getState().mode).toBe('repicking')
  controller.dispose()
})
