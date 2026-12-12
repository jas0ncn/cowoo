import { describe, expect, it, vi } from 'vitest'
import {
  attachCloseTabShortcutListener,
  createCloseTabShortcutDispatcher,
  createMainWindowCloseTabTrigger,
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

describe('createMainWindowCloseTabTrigger', () => {
  it('only dispatches menu triggers when the main window is focused', () => {
    const mainWin = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() }
    } as unknown as Electron.BrowserWindow
    const detachedDevTools = {
      isDestroyed: () => false,
      webContents: { send: vi.fn() }
    } as unknown as Electron.BrowserWindow

    let focused: Electron.BrowserWindow | null = detachedDevTools
    const trigger = createMainWindowCloseTabTrigger(
      () => mainWin,
      () => focused
    )

    // Detached DevTools focused -> menu trigger must not mutate background main window.
    trigger.onMenuCloseActiveTab()
    expect(mainWin.webContents.send).not.toHaveBeenCalled()

    // No window focused -> ignored.
    focused = null
    trigger.onMenuCloseActiveTab()
    expect(mainWin.webContents.send).not.toHaveBeenCalled()

    // Main window focused -> dispatches IPC payload with triggeredAt.
    focused = mainWin
    trigger.onMenuCloseActiveTab()
    expect(mainWin.webContents.send).toHaveBeenCalledWith('cowoo:close-active-tab', {
      triggeredAt: expect.any(Number)
    })
  })
})
