import { EventEmitter } from 'node:events'
import type { BrowserWindow, Display } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import type { ScreenSnapSessionState } from '@cowoo/shared'
import type { ScreenInspectorAdapter } from './screen-inspector.js'
import { ScreenSnapMainLink } from './screen-snap-main-link.js'

vi.mock('electron', () => ({
  screen: { getDisplayMatching: ({ x }: { x: number }) => ({ id: x }) }
}))

const display = { id: 1 } as Display
const target = { projectId: 'p', threadId: 't', directAgentId: 'a' }
const current = () => true
const anchor = { onScreen: true, desktopWindowId: 123, topExternalBehindPid: 42 }

function setup(platform: NodeJS.Platform = 'darwin') {
  const win = Object.assign(new EventEmitter(), {
    isVisible: vi.fn(() => true),
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    isFullScreen: vi.fn(() => false),
    isSimpleFullScreen: vi.fn(() => false),
    isFocused: vi.fn(() => true),
    getBounds: vi.fn(() => ({ x: 1 })),
    getMediaSourceId: () => 'window:100:0',
    blur: vi.fn(),
    moveAbove: vi.fn(),
    restore: vi.fn(),
    moveTop: vi.fn(),
    minimize: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(() => win.emit('focus')),
    show: vi.fn(() => win.emit('show')),
    webContents: Object.assign(new EventEmitter(), {
      send: vi.fn(),
      isLoadingMainFrame: vi.fn(() => false)
    })
  })
  const main = win as unknown as BrowserWindow
  const panel = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 1 })
  } as unknown as BrowserWindow
  let mode: ScreenSnapSessionState['mode'] = 'chatting'
  const session = {
    getState: () => ({ mode, recentSessions: [target] }) as unknown as ScreenSnapSessionState,
    close: vi.fn(() => {
      mode = 'idle'
    })
  }
  const ensure = vi.fn(() => main)
  const inspector = {
    windowOrder: vi
      .fn<NonNullable<ScreenInspectorAdapter['windowOrder']>>()
      .mockResolvedValue(anchor),
    activateBehindApp: vi.fn(async () => {})
  }
  const link = new ScreenSnapMainLink(
    () => main,
    ensure,
    () => panel,
    () => session,
    inspector as unknown as ScreenInspectorAdapter,
    platform
  )
  link.attachMainWindowCoexistence(main)
  return { link, win, session, inspector, ensure }
}

afterEach(() => vi.useRealTimers())

it('closes the mini before restoring a loading main window and delivering the exact target', () => {
  const { win, link, session } = setup()
  win.isMinimized.mockReturnValue(true)
  win.webContents.isLoadingMainFrame.mockReturnValue(true)
  link.openMainAndCloseMini(target)
  expect(session.close).toHaveBeenCalledOnce()
  expect(win.show).not.toHaveBeenCalled()
  win.webContents.emit('did-finish-load')
  expect(session.close).toHaveBeenCalledBefore(win.restore)
  expect(win.restore).toHaveBeenCalledBefore(win.show)
  expect(win.show).toHaveBeenCalledBefore(win.focus)
  expect(win.focus).toHaveBeenCalledBefore(win.webContents.send)
  expect(win.webContents.send).toHaveBeenCalledWith('cowoo:focus-thread', target)
  expect(session.close).toHaveBeenCalledOnce()
})

it('synchronizes a live main window without restoring, focusing or recreating it', () => {
  const { win, link, ensure, session } = setup()
  win.isMinimized.mockReturnValue(true)
  link.syncMainSessionSilent(target)
  win.isDestroyed.mockReturnValue(true)
  link.syncMainSessionSilent(target)
  expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith('cowoo:sync-thread-silent', target)
  for (const action of [win.show, win.focus, win.restore, win.moveTop, ensure, session.close])
    expect(action).not.toHaveBeenCalled()
})

it('keeps chat on a passive Space return until the same-display main window takes focus', () => {
  const { win, session } = setup()
  win.isFocused.mockReturnValue(false)
  win.isVisible.mockReturnValue(false)
  win.emit('hide')
  win.isVisible.mockReturnValue(true)
  win.emit('show')
  expect(session.close).not.toHaveBeenCalled()
  win.isFocused.mockReturnValue(true)
  win.emit('focus')
  expect(session.close).toHaveBeenCalledOnce()
})

it.each(['focus', 'show'])('only yields to %s on the same display', (event) => {
  const { win, session } = setup()
  win.getBounds.mockReturnValue({ x: 2 })
  win.emit(event)
  expect(session.close).not.toHaveBeenCalled()
  win.getBounds.mockReturnValue({ x: 1 })
  win.emit(event)
  expect(session.close).toHaveBeenCalledOnce()
})

it.each([
  'hidden',
  'minimized',
  'other display',
  'unfocused',
  'fullscreen',
  'simple fullscreen',
  'other OS',
  'destroyed'
])('never lowers when the main window is %s', async (condition) => {
  const { link, inspector, win } = setup(condition === 'other OS' ? 'win32' : 'darwin')
  if (condition === 'hidden') win.isVisible.mockReturnValue(false)
  if (condition === 'minimized') win.isMinimized.mockReturnValue(true)
  if (condition === 'other display') win.getBounds.mockReturnValue({ x: 2 })
  if (condition === 'unfocused') win.isFocused.mockReturnValue(false)
  if (condition === 'fullscreen') win.isFullScreen.mockReturnValue(true)
  if (condition === 'simple fullscreen') win.isSimpleFullScreen.mockReturnValue(true)
  if (condition === 'destroyed') win.isDestroyed.mockReturnValue(true)
  await link.lowerMainWindowForPicker(display, current)
  expect(inspector.windowOrder).not.toHaveBeenCalled()
  expect(win.blur).not.toHaveBeenCalled()
})

it('only blurs when an app can be revealed and the opening is still current', async () => {
  const { link, win, inspector } = setup()
  inspector.windowOrder.mockResolvedValueOnce({ onScreen: true })
  await link.lowerMainWindowForPicker(display, current)
  await link.lowerMainWindowForPicker(display, () => false)
  expect(win.blur).not.toHaveBeenCalled()
  expect(inspector.activateBehindApp).not.toHaveBeenCalled()
})

it('moves just above the wallpaper, verifies the order and ignores transient focus', async () => {
  vi.useFakeTimers()
  const { link, inspector, win, session } = setup()
  inspector.windowOrder.mockResolvedValueOnce(anchor).mockResolvedValueOnce({ onScreen: true })
  await link.lowerMainWindowForPicker(display, current)
  expect(win.blur).toHaveBeenCalledBefore(win.moveAbove)
  expect(win.moveAbove).toHaveBeenCalledWith('window:123:0')
  expect(win.hide).not.toHaveBeenCalled()
  expect(win.minimize).not.toHaveBeenCalled()
  expect(inspector.activateBehindApp).not.toHaveBeenCalled()
  win.emit('focus')
  expect(session.close).not.toHaveBeenCalled()
  vi.advanceTimersByTime(351)
  win.emit('focus')
  expect(session.close).toHaveBeenCalledOnce()
})

it.each(['no anchor', 'unchanged', 'throw'])(
  'activates the app behind a failed lowering (%s)',
  async (failure) => {
    const { link, win, inspector } = setup()
    if (failure === 'no anchor')
      inspector.windowOrder.mockResolvedValueOnce({ onScreen: true, topExternalBehindPid: 42 })
    if (failure === 'throw')
      win.moveAbove.mockImplementation(() => {
        throw Error('unavailable')
      })
    await link.lowerMainWindowForPicker(display, current)
    expect(inspector.activateBehindApp).toHaveBeenCalledExactlyOnceWith(42, 100, display)
  }
)

it('verifies an unfocused fullscreen main window against the currently visible Space', async () => {
  const { link, win, inspector } = setup()
  win.isFullScreen.mockReturnValue(true)
  expect(await link.preparePicker(display, current)).toBe(true)
  win.isFocused.mockReturnValue(false)
  inspector.windowOrder.mockResolvedValueOnce({ onScreen: false })
  expect(await link.isMainFullscreenActiveSpace(display)).toBe(false)
  expect(inspector.windowOrder).toHaveBeenCalledWith('checkSelfAtCenter', display, 100)
  expect(await link.isMainFullscreenActiveSpace(display)).toBe(true)
  expect(win.blur).not.toHaveBeenCalled()
})

it('restores the main window and opens the dedicated settings page after loading', () => {
  const { win, link } = setup()
  win.isMinimized.mockReturnValue(true)
  win.webContents.isLoadingMainFrame.mockReturnValue(true)
  link.openShortcutSettings()
  expect(win.webContents.send).not.toHaveBeenCalled()
  win.webContents.emit('did-finish-load')
  expect(win.restore).toHaveBeenCalledBefore(win.show)
  expect(win.focus).toHaveBeenCalledBefore(win.webContents.send)
  expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith('cowoo:open-settings', 'screenSnap')
})
