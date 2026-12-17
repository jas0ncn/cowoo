import { afterEach, expect, it, vi } from 'vitest'
import { formatScreenSnapShortcut } from '../screen-snap/screen-snap-shortcut-label'
import {
  isScreenSnapGuideSupported,
  welcomePages,
  getScreenSnapPermissionReadiness
} from './screen-snap-guide-support'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function pages(platform: string, shim = false, search = '') {
  vi.stubGlobal('window', {
    cowooDesktop: { platform, getDaemonWebSocketUrl: shim ? vi.fn() : undefined },
    location: { search }
  })
  return welcomePages(isScreenSnapGuideSupported())
}

it('adds a page before permissions only on macOS Desktop', () => {
  expect(pages('darwin')).toEqual([
    'workspace',
    'team',
    'relay',
    'files',
    'screenSnap',
    'permissions'
  ])
  for (const platform of ['win32', 'linux']) {
    expect(pages(platform, false, '?screenSnapGuide')).toHaveLength(5)
  }
})

it('excludes a Mac browser even with a supported shim except for explicit dev preview', () => {
  vi.stubEnv('DEV', true)
  expect(pages('darwin', true)).toEqual(['workspace', 'team', 'relay', 'files', 'permissions'])
  expect(pages('darwin', true, '?screenSnapGuide')).toHaveLength(6)
  vi.stubEnv('DEV', false)
  expect(pages('darwin', true, '?screenSnapGuide')).toHaveLength(5)
})

it('formats the configured shortcut without changing unknown accelerators', () => {
  expect(formatScreenSnapShortcut('Alt+Space', 'darwin')).toBe('⌥ Space')
  expect(formatScreenSnapShortcut('Command+Shift+K', 'darwin')).toBe('⌘⇧K')
  expect(formatScreenSnapShortcut('Control+Alt+Shift+U', 'darwin')).toBe('⌃⌥⇧U')
  expect(formatScreenSnapShortcut('Alt+Space', 'win32')).toBe('Alt+Space')
  expect(formatScreenSnapShortcut('Unknown+L', 'darwin')).toBe('Unknown+L')
})

it('prioritizes recording and a pending restart before accessibility and the try action', () => {
  const ready = {
    accessibility: true,
    screenRecording: true,
    platformSupported: true,
    screenRecordingRequiresRestart: false
  }
  expect(getScreenSnapPermissionReadiness(ready)).toBe('ready')
  expect(getScreenSnapPermissionReadiness({ ...ready, accessibility: false })).toBe('accessibility')
  expect(
    getScreenSnapPermissionReadiness({ ...ready, accessibility: false, screenRecording: false })
  ).toBe('screen-capture')
  expect(getScreenSnapPermissionReadiness({ ...ready, screenRecordingRequiresRestart: true })).toBe(
    'screen-capture'
  )
})
