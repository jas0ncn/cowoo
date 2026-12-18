import { EventEmitter } from 'node:events'
import type { BrowserWindow, Display, Rectangle } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createAuxiliaryWindow } from './auxiliary-window.js'
import type { WindowOnScreen } from './screen-snap-space.js'
import { ScreenSnapWindowManager } from './screen-snap-window-manager.js'

const { nearestDisplay, matchingDisplay, cursor, register, unregister } = vi.hoisted(() => ({
  nearestDisplay: vi.fn(),
  matchingDisplay: vi.fn(),
  cursor: vi.fn(),
  register: vi.fn<(key: string, action: () => void) => boolean>(),
  unregister: vi.fn()
}))
vi.mock('electron', () => ({
  globalShortcut: { register, unregister },
  screen: {
    getDisplayNearestPoint: nearestDisplay,
    getDisplayMatching: matchingDisplay,
    getCursorScreenPoint: cursor
  }
}))
vi.mock('./auxiliary-window.js', () => ({ createAuxiliaryWindow: vi.fn() }))

const display = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1440, height: 940 },
  workArea: { x: 0, y: 38, width: 1440, height: 902 }
} as Display
const point = { x: 400, y: 250 }

class TestWindow extends EventEmitter {
  private bounds = { x: 0, y: 0, width: 1, height: 1 }
  webContents = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    ipc: new EventEmitter(),
    mainFrame: {}
  })
  destroyed = false
  visible = false
  focused = false
  isFocused = () => this.focused
  isVisible = () => this.visible
  isDestroyed = () => this.destroyed
  isMinimized = () => false
  getBounds = () => this.bounds
  setBounds = (bounds: Rectangle) => {
    this.bounds = bounds
  }
  setOpacity = vi.fn()
  setAlwaysOnTop = vi.fn()
  setVisibleOnAllWorkspaces = vi.fn()
  getMediaSourceId = () => 'window:314:0'
  setIgnoreMouseEvents = vi.fn()
  show = vi.fn(() => {
    this.visible = true
    this.focused = true
  })
  showInactive = vi.fn(() => {
    this.visible = true
  })
  hide = vi.fn(() => {
    if (!this.visible) return
    this.visible = false
    this.focused = false
    this.emit('hide')
  })
  focus = vi.fn(() => {
    this.focused = true
  })
  destroy = vi.fn(() => {
    this.destroyed = true
    this.visible = false
    this.emit('closed')
  })
}

const create = vi.mocked(createAuxiliaryWindow)
const windows = new Map<string, TestWindow>()

function fixtures(canRegister = true, onScreen?: WindowOnScreen) {
  register.mockReturnValue(canRegister)
  const close = vi.fn(() => manager.hide())
  const interrupted = vi.fn()
  const manager = new ScreenSnapWindowManager(close, vi.fn(), close, interrupted, onScreen)
  manager.showPicker(display, point, true, false)
  const overlay = windows.get('screen-snap-overlay')!
  const panel = windows.get('screen-snap-panel')!
  const ready = () => {
    manager.rendererReady(panel as unknown as BrowserWindow)
    manager.rendererReady(overlay as unknown as BrowserWindow)
  }
  return { manager, overlay, panel, ready, close, interrupted }
}

beforeEach(() => {
  vi.clearAllMocks()
  windows.clear()
  create.mockImplementation((route) => {
    const win = new TestWindow()
    if (route === 'screen-snap-overlay') win.getMediaSourceId = () => 'window:469:0'
    windows.set(route, win)
    return { win: win as unknown as BrowserWindow, loaded: Promise.resolve() }
  })
  nearestDisplay.mockReturnValue(display)
  matchingDisplay.mockReturnValue(display)
  cursor.mockReturnValue({ x: 0, y: 0 })
})

afterEach(() => vi.useRealTimers())

it('keeps the overlay below the menu bar and reserves global Escape before intercepting input', async () => {
  const { manager, overlay, panel, ready, close } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  expect(overlay.getBounds()).toEqual(display.workArea)
  expect(overlay.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
  expect(panel.setAlwaysOnTop).toHaveBeenCalledWith(true, 'modal-panel')
  expect(register).toHaveBeenCalledWith('Escape', close)
  expect(register.mock.invocationCallOrder[0]!).toBeLessThan(
    overlay.setIgnoreMouseEvents.mock.invocationCallOrder.at(-1)!
  )
  register.mock.calls[0]![1]()
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
  expect(overlay.isVisible()).toBe(false)
  expect(panel.isVisible()).toBe(false)
  expect(unregister).toHaveBeenCalledExactlyOnceWith('Escape')
  manager.dispose()
})

it('never intercepts when Escape cannot be registered', async () => {
  const { manager, overlay, panel, ready, close, interrupted } = fixtures(false)
  ready()
  await vi.waitFor(() => expect(interrupted).toHaveBeenCalled())
  expect(panel.isVisible()).toBe(true)
  expect(close).not.toHaveBeenCalled()
  expect(overlay.showInactive).not.toHaveBeenCalled()
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
  manager.dispose()
})

it('keeps a delayed renderer click-through and cancels startup at the deadline', async () => {
  vi.useFakeTimers()
  const { manager, overlay, panel, ready, close } = fixtures()
  manager.rendererReady(overlay as unknown as BrowserWindow)
  await vi.advanceTimersByTimeAsync(4001)
  expect(close).toHaveBeenCalled()
  expect(register).not.toHaveBeenCalled()
  ready()
  await vi.advanceTimersByTimeAsync(1)
  expect(panel.show).not.toHaveBeenCalled()
  expect(overlay.showInactive).not.toHaveBeenCalled()
  manager.dispose()
})

it.each(['hide', 'closed', 'render-process-gone', 'unresponsive'])(
  'releases overlay input immediately when the panel emits %s',
  async (event) => {
    const { manager, overlay, panel, ready, close } = fixtures()
    ready()
    await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
    if (event === 'render-process-gone') panel.webContents.emit(event)
    else if (event === 'hide') panel.hide()
    else panel.emit(event)
    expect(close).toHaveBeenCalled()
    expect(overlay.isVisible()).toBe(false)
    expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    expect(unregister).toHaveBeenCalledExactlyOnceWith('Escape')
    manager.dispose()
  }
)

it('discards an unmounted panel and waits for a fresh renderer before enabling input', async () => {
  const { manager, overlay, panel, ready } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  const channel = 'cowoo:screen-snap-renderer-failed'
  panel.webContents.ipc.emit(channel, { senderFrame: {} })
  expect(panel.isVisible()).toBe(true)
  panel.webContents.ipc.emit(channel, { senderFrame: panel.webContents.mainFrame })
  expect(panel.isDestroyed()).toBe(true)
  expect(overlay.isVisible()).toBe(false)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
  expect(unregister).toHaveBeenCalledExactlyOnceWith('Escape')

  manager.showPicker(display, point, true, false)
  const replacement = windows.get('screen-snap-panel')!
  expect(replacement).not.toBe(panel)
  expect(replacement.isVisible()).toBe(false)
  manager.rendererReady(replacement as unknown as BrowserWindow)
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  expect(replacement.isVisible()).toBe(true)
  manager.dispose()
})

it('keeps Escape armed with scrolling passthrough and intercepts only inside the toolbar', async () => {
  const { manager, overlay, ready } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  manager.setScrollMode(true)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  manager.setScrollToolbarHover(true, { x: 0, y: 0, width: 120, height: 40 })
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  cursor.mockReturnValue({ x: 10, y: 55 })
  manager.setScrollToolbarHover(true, { x: 0, y: 0, width: 120, height: 40 })
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: false })
  expect(unregister).not.toHaveBeenCalled()
  cursor.mockReturnValue({ x: 300, y: 300 })
  manager.setScrollToolbarHover(false)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  manager.destroyOverlay()
  expect(overlay.isDestroyed()).toBe(true)
  expect(unregister).toHaveBeenCalledWith('Escape')
  manager.dispose()
})

it('expands the sending panel on its existing display even if the pointer is on another display', async () => {
  const { manager, overlay, panel, ready, close } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  const other = {
    ...display,
    id: 2,
    workArea: { ...display.workArea, x: 1440 }
  }
  nearestDisplay.mockReturnValue(other)
  manager.releaseOverlay()
  manager.destroyOverlay()
  manager.chat()
  await vi.waitFor(() => expect(panel.getBounds().height).toBe(456))
  expect(panel.getBounds().x).toBeLessThan(display.bounds.width)
  expect(panel.isVisible()).toBe(true)
  expect(close).not.toHaveBeenCalled()
  manager.dispose()
})

it('keeps the panel available when the overlay renderer fails after input release', async () => {
  const { manager, overlay, panel, ready, close, interrupted } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  manager.releaseOverlay()
  overlay.webContents.emit('render-process-gone')
  expect(interrupted).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  expect(panel.isVisible()).toBe(true)
  manager.chat()
  await vi.waitFor(() => expect(panel.getBounds().height).toBe(456))
  manager.dispose()
})

it('keeps the locked overlay interactive and a draft stationary unless the new selection overlaps it', async () => {
  const { manager, overlay, panel, ready } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  const item = {
    appName: 'Preview',
    mode: 'element' as const,
    rect: { x: 100, y: 100, width: 80, height: 60 }
  }
  manager.lock(display, item, point)
  await vi.waitFor(() => expect(panel.getBounds().width).toBe(380))
  const original = panel.getBounds()
  manager.lock(display, { ...item, rect: { ...item.rect, x: 1100 } }, { x: 1105, y: 110 }, true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(panel.getBounds()).toEqual(original)
  manager.fitContent(original.height)
  expect(panel.getBounds()).toEqual(original)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  manager.lock(display, { ...item, rect: original }, original, true)
  await vi.waitFor(() => expect(panel.getBounds()).not.toEqual(original))
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  manager.dispose()
})

it('sends previews only to the scrolling overlay and accounts for the panel position', async () => {
  const { manager, overlay, panel, ready } = fixtures()
  const preview = { width: 96, height: 160, jpeg: '/9j/AA==' }
  try {
    ready()
    await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
    manager.sendScrollPreview(preview)
    expect(overlay.webContents.send).not.toHaveBeenCalled()
    manager.setScrollMode(true)
    manager.sendScrollPreview(preview)
    expect(overlay.webContents.send).toHaveBeenCalledExactlyOnceWith(
      'cowoo:screen-snap-scroll-preview',
      {
        ...preview,
        panel: { ...panel.getBounds(), y: panel.getBounds().y - overlay.getBounds().y }
      }
    )
    expect(panel.webContents.send).not.toHaveBeenCalled()
    manager.releaseOverlay()
    manager.sendScrollPreview(preview)
    expect(overlay.webContents.send).toHaveBeenCalledOnce()
  } finally {
    manager.dispose()
  }
})

it('publishes programmatic panel bounds immediately and keeps the padded frame interactive while picking', async () => {
  const { manager, panel, overlay, ready } = fixtures()
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  const changed = vi.fn(() => manager.getPanelBounds())
  manager.onPanelBoundsChanged = changed
  manager.lock(
    display,
    { appName: 'Preview', mode: 'element', rect: { x: 180, y: 130, width: 200, height: 50 } },
    point
  )
  await vi.waitFor(() => expect(changed).toHaveReturnedWith(panel.getBounds()))
  expect(panel.getBounds().height).toBe(144)
  manager.fitContent(310)
  expect(changed).toHaveLastReturnedWith({ ...panel.getBounds(), height: 310 })
  manager.setPanelHover(false)
  expect(panel.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false, { forward: false })
  manager.releaseOverlay()
  manager.setPanelHover(false)
  expect(panel.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
  manager.dispose()
})

it('rejoins fullscreen Spaces on every reveal without activating the main app', async () => {
  const onScreen = vi.fn<WindowOnScreen>().mockResolvedValue(true)
  const { manager, panel, overlay, ready, close } = fixtures(true, onScreen)
  ready()
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  const options = { visibleOnFullScreen: true, skipTransformProcessType: true }
  for (const win of [panel, overlay]) {
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true, options)
    expect(win.setVisibleOnAllWorkspaces.mock.invocationCallOrder[0]!).toBeLessThan(
      win.showInactive.mock.invocationCallOrder[0]!
    )
  }
  expect(onScreen.mock.calls).toEqual([[314], [469]])
  expect(panel.show).not.toHaveBeenCalled()
  expect(panel.focus).toHaveBeenCalledOnce()
  expect(overlay.focus).not.toHaveBeenCalled()
  manager.lock(
    display,
    { appName: 'Notes', mode: 'element', rect: { ...point, width: 180, height: 42 } },
    point
  )
  await vi.waitFor(() => expect(onScreen).toHaveBeenCalledTimes(3))
  manager.chat()
  await vi.waitFor(() => expect(onScreen).toHaveBeenCalledTimes(4))
  expect(panel.focus).toHaveBeenCalledOnce()
  manager.hide()
  manager.showPicker(display, point, true, false)
  await vi.waitFor(() => expect(overlay.isVisible()).toBe(true))
  expect(panel.setAlwaysOnTop).toHaveBeenCalledTimes(4)
  expect(panel.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(4)
  expect(overlay.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(2)
  expect(panel.focus).toHaveBeenCalledTimes(2)
  expect(close).not.toHaveBeenCalled()
  manager.dispose()
})

it('restores chat passively when a Space switch interrupts a pending repick', async () => {
  const pending = Promise.withResolvers<boolean>()
  const onScreen = vi
    .fn<WindowOnScreen>()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue(true)
  const { manager, panel, overlay, ready } = fixtures(true, onScreen)
  ready()
  await vi.waitFor(() => expect(onScreen).toHaveBeenCalledOnce())
  manager.destroyOverlay()
  manager.chat(false)
  pending.resolve(true)
  await vi.waitFor(() => expect(panel.getBounds().height).toBe(456))
  expect(panel.isVisible()).toBe(true)
  expect(panel.focus).not.toHaveBeenCalled()
  expect(overlay.isDestroyed()).toBe(true)
  expect(register).not.toHaveBeenCalled()
  manager.dispose()
})

it('repairs an off-Space panel before focusing it or intercepting any input', async () => {
  vi.useFakeTimers()
  const onScreen = vi.fn<WindowOnScreen>().mockResolvedValueOnce(false).mockResolvedValue(true)
  const { manager, panel, overlay, ready } = fixtures(true, onScreen)
  ready()
  await vi.advanceTimersByTimeAsync(0)
  expect(panel.isVisible()).toBe(true)
  expect(panel.focus).not.toHaveBeenCalled()
  expect(overlay.showInactive).not.toHaveBeenCalled()
  expect(register).not.toHaveBeenCalled()
  expect(panel.setVisibleOnAllWorkspaces.mock.calls.map(([enabled]) => enabled)).toEqual([
    true,
    false,
    true
  ])
  await vi.advanceTimersByTimeAsync(100)
  expect(onScreen.mock.calls).toEqual([[314], [314], [469]])
  expect(panel.focus).toHaveBeenCalledOnce()
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  manager.dispose()
})

it('replaces a stranded cached panel on the same shortcut and waits for its new renderer', async () => {
  vi.useFakeTimers()
  const onScreen = vi.fn<WindowOnScreen>().mockResolvedValue(true)
  const { manager, panel, overlay, close, ready } = fixtures(true, onScreen)
  ready()
  await vi.advanceTimersByTimeAsync(0)
  manager.hide()
  onScreen.mockResolvedValueOnce(false).mockResolvedValueOnce(false)
  manager.showPicker(display, point, true, false)
  await vi.advanceTimersByTimeAsync(100)
  expect(panel.isDestroyed()).toBe(true)
  const replacement = windows.get('screen-snap-panel')!
  expect(replacement).not.toBe(panel)
  expect(overlay.isVisible()).toBe(false)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
  manager.rendererReady(replacement as unknown as BrowserWindow)
  await vi.advanceTimersByTimeAsync(0)
  expect(replacement.isFocused()).toBe(true)
  expect(overlay.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
  expect(close).not.toHaveBeenCalled()
  manager.dispose()
})

it('releases Escape and never intercepts input when only the overlay is off Space', async () => {
  vi.useFakeTimers()
  const onScreen = vi.fn<WindowOnScreen>(async (id) => id === 314)
  const { manager, overlay, panel, ready, interrupted } = fixtures(true, onScreen)
  ready()
  await vi.advanceTimersByTimeAsync(100)
  expect(panel.isFocused()).toBe(true)
  expect(overlay.setIgnoreMouseEvents).not.toHaveBeenCalledWith(false)
  expect(overlay.isDestroyed()).toBe(true)
  expect(unregister).toHaveBeenCalledExactlyOnceWith('Escape')
  expect(interrupted).toHaveBeenCalledOnce()
  manager.dispose()
})

it('discards a panel still missing from WindowServer and can open a fresh one', async () => {
  vi.useFakeTimers()
  const onScreen = vi.fn<WindowOnScreen>().mockResolvedValue(false)
  const { manager, panel, overlay, close, ready } = fixtures(true, onScreen)
  ready()
  await vi.advanceTimersByTimeAsync(100)
  expect(close).toHaveBeenCalledOnce()
  expect(panel.isDestroyed()).toBe(true)
  expect(panel.focus).not.toHaveBeenCalled()
  expect(overlay.showInactive).not.toHaveBeenCalled()
  expect(register).not.toHaveBeenCalled()
  onScreen.mockResolvedValue(true)
  manager.showPicker(display, point, true, false)
  const next = windows.get('screen-snap-panel')!
  expect(next).not.toBe(panel)
  manager.rendererReady(next as unknown as BrowserWindow)
  await vi.advanceTimersByTimeAsync(0)
  expect(next.isFocused()).toBe(true)
  expect(overlay.isVisible()).toBe(true)
  manager.dispose()
})

it.each(['panel', 'overlay'])('ignores a late %s Space check after dismissal', async (kind) => {
  const pending = Promise.withResolvers<boolean>()
  const onScreen = vi.fn<WindowOnScreen>((id) =>
    id === (kind === 'panel' ? 314 : 469) ? pending.promise : Promise.resolve(true)
  )
  const { manager, panel, overlay, ready } = fixtures(true, onScreen)
  ready()
  await vi.waitFor(() => expect(onScreen).toHaveBeenCalledWith(kind === 'panel' ? 314 : 469))
  manager.hide()
  pending.resolve(true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(panel.isFocused()).toBe(false)
  expect(overlay.isVisible()).toBe(false)
  expect(overlay.setIgnoreMouseEvents).not.toHaveBeenCalledWith(false)
  manager.dispose()
})
