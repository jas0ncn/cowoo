import { ScreenSnapSettingsSchema, type ScreenSnapSettingsState } from '@cowoo/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { observeScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'
import { hasNativeScreenSnap, resolveSettingsNavigation } from './screen-snap-settings-navigation'

vi.mock('@/state/sidebar-context', () => ({ currentSidebarKey: () => '' }))
vi.mock('@/i18n/renderer-i18n', () => ({ setRendererUiLanguage: vi.fn() }))

const nativeState: ScreenSnapSettingsState = {
  settings: ScreenSnapSettingsSchema.parse({ enabled: false }),
  shortcutStatus: 'disabled',
  permissions: {
    accessibility: false,
    screenRecording: false,
    screenRecordingRequiresRestart: false,
    platformSupported: true
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps the integration available with the shortcut disabled and both permissions off', () => {
  vi.stubGlobal('window', {
    cowooDesktop: { platform: 'darwin', screenSnap: { getSettings: vi.fn() } }
  })
  expect(hasNativeScreenSnap()).toBe(true)
  expect(resolveSettingsNavigation('screenSnap', true, nativeState)).toEqual({
    activeSection: 'screenSnap',
    showScreenSnap: true
  })
})

it.each([
  { platform: 'darwin', getDaemonWebSocketUrl: vi.fn(), screenSnap: { getSettings: vi.fn() } },
  { platform: 'darwin' },
  { platform: 'linux', screenSnap: { getSettings: vi.fn() } },
  { platform: 'win32', screenSnap: { getSettings: vi.fn() } }
])('ignores simulated support and missing desktop bridges on $platform', (cowooDesktop) => {
  vi.stubGlobal('window', { cowooDesktop, location: { search: '?screenSnapGuide' } })
  expect(hasNativeScreenSnap()).toBe(false)
  expect(resolveSettingsNavigation('screenSnap', hasNativeScreenSnap(), nativeState)).toEqual({
    activeSection: 'appearance',
    showScreenSnap: false
  })
})

it('preserves pending requests and only redirects unavailable Screen Snap sections', () => {
  expect(resolveSettingsNavigation('screenSnap', true, undefined)).toEqual({
    activeSection: 'screenSnap',
    showScreenSnap: false
  })
  const unavailable = {
    ...nativeState,
    permissions: { ...nativeState.permissions, platformSupported: false }
  }
  for (const value of [unavailable, null]) {
    expect(resolveSettingsNavigation('screenSnap', true, value)).toEqual({
      activeSection: 'appearance',
      showScreenSnap: false
    })
    expect(resolveSettingsNavigation('browser', true, value).activeSection).toBe('browser')
  }
})

it('highlights the shortcut for direct opens and clears focus on manual navigation or close', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null })
  const { useUiShellStore: shell } = await import('@/state/ui-shell-store')
  const ui = shell.getState()
  ui.openSettings('screenSnap')
  expect(shell.getState()).toMatchObject({
    settingsOpen: true,
    settingsSection: 'screenSnap',
    settingsFocusTarget: 'screenSnapShortcut'
  })
  ui.selectSettingsSection('appearance')
  expect(shell.getState().settingsFocusTarget).toBeNull()
  ui.selectSettingsSection('screenSnap')
  expect(shell.getState().settingsFocusTarget).toBeNull()
  ui.openSettings('screenSnap')
  ui.closeSettings()
  expect(shell.getState().settingsFocusTarget).toBeNull()
  ui.openSettings()
  expect(shell.getState()).toMatchObject({
    settingsSection: 'appearance',
    settingsFocusTarget: null
  })
})

it('allows a slow initial permission read to finish and stops polling on unmount', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  const api = {
    getSettings: vi.fn(
      () =>
        new Promise<ScreenSnapSettingsState>((resolve) =>
          setTimeout(() => resolve(nativeState), 950)
        )
    )
  }
  const update = vi.fn()
  const unavailable = vi.fn()
  const dispose = observeScreenSnapSettings(api, 'live', update, unavailable)
  await vi.advanceTimersByTimeAsync(1000)
  expect(update).toHaveBeenCalledExactlyOnceWith(nativeState)
  expect(api.getSettings).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(750)
  expect(api.getSettings).toHaveBeenCalledTimes(2)
  dispose()
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(5000)
  expect(update).toHaveBeenCalledOnce()
  expect(unavailable).not.toHaveBeenCalled()
  expect(api.getSettings).toHaveBeenCalledTimes(2)
})

it('releases a pending deep link if native settings never respond', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  const api = { getSettings: () => new Promise<ScreenSnapSettingsState>(() => {}) }
  const unavailable = vi.fn()
  const dispose = observeScreenSnapSettings(api, 'live', vi.fn(), unavailable)
  await vi.advanceTimersByTimeAsync(4000)
  expect(unavailable).toHaveBeenCalledOnce()
  dispose()
})
