import { EventEmitter } from 'node:events'
import { BrowserWindow } from 'electron'
import { createAuxiliaryWindow } from '../screen-snap/auxiliary-window.js'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attachCloseTabShortcutListener,
  createCloseTabShortcutDispatcher,
  windowCloseShortcut,
  isCloseTabShortcut,
  type CloseTabKeyInput
} from './close-tab-shortcut'

const baseInput: CloseTabKeyInput = {
  type: 'keyDown',
  key: 'w',
  code: 'KeyW',
  meta: false,
  control: false,
  alt: false,
  shift: false,
  isAutoRepeat: false
}

describe('isCloseTabShortcut', () => {
  it('matches Cmd+W on macOS and Ctrl+W on Windows/Linux', () => {
    expect(isCloseTabShortcut({ ...baseInput, meta: true }, 'darwin')).toBe(true)
    expect(isCloseTabShortcut({ ...baseInput, key: 'W', meta: true }, 'darwin')).toBe(true)
    expect(isCloseTabShortcut({ ...baseInput, control: true }, 'win32')).toBe(true)
    expect(isCloseTabShortcut({ ...baseInput, control: true }, 'linux')).toBe(true)
  })

  it('rejects wrong platform modifiers, extra modifiers, and keyUp events', () => {
    expect(isCloseTabShortcut({ ...baseInput, control: true }, 'darwin')).toBe(false)
    expect(isCloseTabShortcut({ ...baseInput, meta: true, control: true }, 'darwin')).toBe(false)
    expect(isCloseTabShortcut({ ...baseInput, meta: true }, 'win32')).toBe(false)
    expect(isCloseTabShortcut({ ...baseInput, control: true, meta: true }, 'linux')).toBe(false)
    expect(isCloseTabShortcut({ ...baseInput, meta: true, shift: true }, 'darwin')).toBe(false)
    expect(isCloseTabShortcut({ ...baseInput, meta: true, alt: true }, 'darwin')).toBe(false)
    expect(isCloseTabShortcut({ ...baseInput, type: 'keyUp', meta: true }, 'darwin')).toBe(false)
  })

  it('supports IME and non-Latin layouts without hijacking AZERTY or Dvorak shortcuts', () => {
    expect(isCloseTabShortcut({ ...baseInput, key: 'ц', code: 'KeyW', meta: true }, 'darwin')).toBe(
      true
    )
    expect(
      isCloseTabShortcut({ ...baseInput, key: 'Process', code: 'KeyW', control: true }, 'win32')
    ).toBe(true)
    expect(isCloseTabShortcut({ ...baseInput, key: 'z', code: 'KeyW', meta: true }, 'darwin')).toBe(
      false
    )
    expect(isCloseTabShortcut({ ...baseInput, key: ',', code: 'KeyW', meta: true }, 'darwin')).toBe(
      false
    )
    expect(isCloseTabShortcut({ ...baseInput, key: 'w', code: 'KeyZ', meta: true }, 'darwin')).toBe(
      true
    )
  })
})

describe('createCloseTabShortcutDispatcher', () => {
  it('dedupes opposite-source echoes within 30ms but allows rapid same-source presses', () => {
    let clock = 1000
    const dispatched: number[] = []
    const dispatch = createCloseTabShortcutDispatcher((at) => dispatched.push(at), {
      dedupeWindowMs: 30,
      now: () => clock
    })

    // Rapid 4x presses from the same source at 0ms intervals all pass through.
    dispatch('menu')
    dispatch('menu')
    dispatch('menu')
    dispatch('menu')
    expect(dispatched).toEqual([1000, 1000, 1000, 1000])

    // Opposite source within 30ms is suppressed as an echo.
    clock = 1020
    dispatch('before-input-event')
    expect(dispatched).toHaveLength(4)

    // Opposite source after 30ms is accepted.
    clock = 1031
    dispatch('before-input-event')
    expect(dispatched).toEqual([1000, 1000, 1000, 1000, 1031])

    // Reverse opposite source within 30ms is suppressed.
    clock = 1060
    dispatch('menu')
    expect(dispatched).toHaveLength(5)
  })
})

describe('attachCloseTabShortcutListener', () => {
  it('prevents default on match and suppresses dispatch on auto-repeat', () => {
    const handlers = new Map<string, (...args: unknown[]) => void>()
    const webContents = {
      on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
        handlers.set(event, listener)
        return webContents
      })
    } as unknown as Pick<Electron.WebContents, 'on'>

    const onTrigger = vi.fn()
    attachCloseTabShortcutListener(webContents, onTrigger, 'darwin')
    const listener = handlers.get('before-input-event')!

    const normalEvent = { preventDefault: vi.fn() }
    listener(normalEvent, { ...baseInput, meta: true })
    expect(normalEvent.preventDefault).toHaveBeenCalledOnce()
    expect(onTrigger).toHaveBeenCalledOnce()

    const repeatEvent = { preventDefault: vi.fn() }
    listener(repeatEvent, { ...baseInput, meta: true, isAutoRepeat: true })
    expect(repeatEvent.preventDefault).toHaveBeenCalledOnce()
    expect(onTrigger).toHaveBeenCalledOnce()

    const otherEvent = { preventDefault: vi.fn() }
    listener(otherEvent, { ...baseInput, key: 'k', code: 'KeyK', meta: true })
    expect(otherEvent.preventDefault).not.toHaveBeenCalled()
    expect(onTrigger).toHaveBeenCalledOnce()
  })
})

const focused = vi.hoisted(() => vi.fn<() => Electron.BrowserWindow | null>())
vi.mock('electron', () => ({
  BrowserWindow: class {
    static getFocusedWindow = focused
    webContents = Object.assign(new EventEmitter(), {
      send: vi.fn(),
      setWindowOpenHandler: vi.fn()
    })
    isDestroyed = vi.fn(() => false)
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setVisibleOnAllWorkspaces = vi.fn()
  }
}))

function pressClose(win: Electron.BrowserWindow) {
  const event = { preventDefault: vi.fn() }
  win.webContents.emit('before-input-event', event, {
    ...baseInput,
    meta: process.platform === 'darwin',
    control: process.platform !== 'darwin'
  })
  expect(event.preventDefault).toHaveBeenCalledOnce()
}

describe('windowCloseShortcut', () => {
  beforeAll(() => {
    vi.useFakeTimers()
  })
  afterAll(() => {
    vi.useRealTimers()
  })
  beforeEach(() => {
    vi.advanceTimersByTime(100)
  })

  it('only sends menu commands to a live registered window with focus', () => {
    const main = new BrowserWindow()
    windowCloseShortcut.attach(main)
    const devTools = new BrowserWindow()
    const overlay = createAuxiliaryWindow('screen-snap-overlay', {}).win
    for (const win of [devTools, overlay, null]) {
      focused.mockReturnValue(win)
      windowCloseShortcut.onMenu()
    }
    expect(overlay.webContents.listenerCount('before-input-event')).toBe(0)
    for (const win of [devTools, overlay, main]) expect(win.webContents.send).not.toHaveBeenCalled()

    focused.mockReturnValue(main)
    windowCloseShortcut.onMenu()
    expect(main.webContents.send).toHaveBeenCalledWith('cowoo:close-active-tab', {
      triggeredAt: expect.any(Number)
    })
    vi.mocked(main.isDestroyed).mockReturnValue(true)
    windowCloseShortcut.onMenu()
    expect(main.webContents.send).toHaveBeenCalledOnce()
  })

  it.each(['screen-snap-panel', 'tcc-guide'] as const)(
    'routes menu and input to %s and drops echoes even if focus changes',
    (route) => {
      const main = new BrowserWindow()
      windowCloseShortcut.attach(main)
      const panel = createAuxiliaryWindow(route, {}).win
      focused.mockReturnValue(panel)
      windowCloseShortcut.onMenu()
      expect(panel.webContents.send).toHaveBeenCalledWith('cowoo:close-active-tab', {
        triggeredAt: Date.now()
      })
      pressClose(panel)
      pressClose(main)
      expect(panel.webContents.send).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(100)
      pressClose(panel)
      expect(panel.webContents.send).toHaveBeenCalledTimes(2)
      focused.mockReturnValue(main)
      windowCloseShortcut.onMenu()
      expect(main.webContents.send).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      windowCloseShortcut.onInput(main)
      expect(main.webContents.send).toHaveBeenCalledOnce()
    }
  )
})
