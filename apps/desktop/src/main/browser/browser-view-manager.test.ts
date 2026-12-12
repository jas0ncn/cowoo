import type { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserViewManager } from './browser-view-manager'
import { START_ELEMENT_PICKER_SCRIPT, STOP_ELEMENT_PICKER_SCRIPT } from './element-picker-script'

interface MockWebContents {
  close: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  loadURL: ReturnType<typeof vi.fn>
  executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>
  emit: (event: string, ...args: unknown[]) => void
}

vi.mock('electron', () => ({
  session: {},
  WebContentsView: class {
    setBounds = vi.fn()
    private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    webContents: MockWebContents = {
      close: vi.fn(),
      isDestroyed: () => false,
      setWindowOpenHandler: vi.fn(),
      on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        const list = this.listeners.get(event) ?? []
        list.push(handler)
        this.listeners.set(event, list)
      }),
      loadURL: vi.fn(),
      executeJavaScriptInIsolatedWorld: vi.fn(() => Promise.resolve(null)),
      emit: (event: string, ...args: unknown[]) => {
        for (const handler of this.listeners.get(event) ?? []) handler(...args)
      }
    }
  }
}))

const tenMinutes = 600_000
const layout = (activeTabId: string | null) => ({ activeTabId, bounds: null, occluded: true })
const visibleLayout = (activeTabId: string | null) => ({
  activeTabId,
  bounds: { x: 0, y: 0, width: 600, height: 800 },
  occluded: false
})

function createMockWindow(focused = true) {
  const win = {
    isDestroyed: () => false,
    isFocused: () => focused,
    contentView: {
      addChildView: vi.fn(),
      removeChildView: vi.fn()
    },
    webContents: {
      send: vi.fn(),
      focus: vi.fn()
    }
  }
  return win
}

afterEach(() => vi.useRealTimers())

it('expires only inactive views and recreates them on selection', () => {
  vi.useFakeTimers()
  const manager = new BrowserViewManager(() => null)
  manager.syncLayout(layout('a'))
  manager.ensureTab('a', 'https://example.com/a')
  const original = manager.getWebContents('a')!
  vi.advanceTimersByTime(tenMinutes * 2)
  expect(original.close).not.toHaveBeenCalled()
  manager.syncLayout(layout('b'))
  vi.advanceTimersByTime(tenMinutes - 1)
  manager.syncLayout(layout('a'))
  vi.advanceTimersByTime(tenMinutes)
  expect(manager.getWebContents('a')).toBe(original)
  manager.syncLayout(layout(null))
  vi.advanceTimersByTime(tenMinutes - 1)
  expect(original.close).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(original.close).toHaveBeenCalledOnce()
  expect(manager.getWebContents('a')).toBeNull()
  expect(manager.ensureTab('a', 'https://example.com/background')).toBeNull()
  manager.syncLayout(layout('a'))
  manager.ensureTab('a', 'https://example.com/last-url')
  const restored = manager.getWebContents('a')!
  expect(restored).not.toBe(original)
  expect(restored.loadURL).toHaveBeenCalledWith('https://example.com/last-url')
  manager.dispose()
})

it('expires views created in the background and clears timers on close and disposal', () => {
  vi.useFakeTimers()
  const manager = new BrowserViewManager(() => null)
  for (const id of ['idle', 'closed', 'disposed']) manager.ensureTab(id, 'https://example.com')
  manager.closeTab('closed')
  manager.syncLayout(layout('disposed'))
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(tenMinutes)
  expect(manager.getWebContents('idle')).toBeNull()
  manager.syncLayout(layout(null))
  expect(vi.getTimerCount()).toBe(1)
  manager.dispose()
  expect(vi.getTimerCount()).toBe(0)
})

it('intercepts close-tab shortcut inside WebContentsView and ignores auto-repeat dispatch', () => {
  const onCloseActiveTab = vi.fn()
  const manager = new BrowserViewManager(() => null, { onCloseActiveTab })
  manager.ensureTab('a', 'https://example.com')
  const wc = manager.getWebContents('a') as unknown as MockWebContents

  const primary =
    process.platform === 'darwin' ? { meta: true, control: false } : { meta: false, control: true }
  const firstEvent = { preventDefault: vi.fn() }
  wc.emit('before-input-event', firstEvent, {
    type: 'keyDown',
    key: 'w',
    code: 'KeyW',
    ...primary,
    alt: false,
    shift: false,
    isAutoRepeat: false
  })
  expect(firstEvent.preventDefault).toHaveBeenCalledOnce()
  expect(onCloseActiveTab).toHaveBeenCalledOnce()

  const repeatEvent = { preventDefault: vi.fn() }
  wc.emit('before-input-event', repeatEvent, {
    type: 'keyDown',
    key: 'w',
    code: 'KeyW',
    ...primary,
    alt: false,
    shift: false,
    isAutoRepeat: true
  })
  expect(repeatEvent.preventDefault).toHaveBeenCalledOnce()
  expect(onCloseActiveTab).toHaveBeenCalledOnce()
  manager.dispose()
})

it('stops an active element picker before closing the browser tab webContents', async () => {
  const manager = new BrowserViewManager(() => null)
  manager.ensureTab('a', 'https://example.com')
  const wc = manager.getWebContents('a') as unknown as MockWebContents

  let resolveStart: ((value: unknown) => void) | undefined
  wc.executeJavaScriptInIsolatedWorld.mockImplementation(
    (_worldId: number, scripts: Array<{ code: string }>) => {
      if (scripts[0]?.code === START_ELEMENT_PICKER_SCRIPT) {
        return new Promise((resolve) => {
          resolveStart = resolve
        })
      }
      return Promise.resolve(null)
    }
  )

  const pickerPromise = manager.startElementPicker('a')
  manager.closeTab('a')

  expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledWith(expect.any(Number), [
    { code: STOP_ELEMENT_PICKER_SCRIPT }
  ])
  const stopOrder = wc.executeJavaScriptInIsolatedWorld.mock.invocationCallOrder.at(-1)!
  const closeOrder = wc.close.mock.invocationCallOrder[0]!
  expect(stopOrder).toBeLessThan(closeOrder)

  resolveStart?.(null)
  await pickerPromise
  manager.dispose()
})

it('restores main window focus only when closing a mounted view in a focused window', () => {
  const focusedWin = createMockWindow(true)
  const focusedManager = new BrowserViewManager(() => focusedWin as unknown as BrowserWindow)
  focusedManager.ensureTab('mounted', 'https://example.com/1')
  focusedManager.ensureTab('background', 'https://example.com/2')
  focusedManager.syncLayout(visibleLayout('mounted'))

  // Closing an unmounted background tab must not focus the main window.
  focusedManager.closeTab('background')
  expect(focusedWin.webContents.focus).not.toHaveBeenCalled()

  // Closing the mounted tab while window is focused restores focus to main window.
  focusedManager.closeTab('mounted')
  expect(focusedWin.webContents.focus).toHaveBeenCalledOnce()
  focusedManager.dispose()

  // Closing a mounted tab while main window is unfocused must not steal OS focus.
  const unfocusedWin = createMockWindow(false)
  const unfocusedManager = new BrowserViewManager(() => unfocusedWin as unknown as BrowserWindow)
  unfocusedManager.ensureTab('mounted', 'https://example.com/3')
  unfocusedManager.syncLayout(visibleLayout('mounted'))
  unfocusedManager.closeTab('mounted')
  expect(unfocusedWin.webContents.focus).not.toHaveBeenCalled()
  unfocusedManager.dispose()
})
