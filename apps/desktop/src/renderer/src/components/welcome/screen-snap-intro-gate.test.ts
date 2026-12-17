import {
  ScreenSnapSettingsSchema,
  type ScreenSnapSessionState,
  type ScreenSnapSettingsState
} from '@cowoo/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  canStartIntro,
  observeScreenSnapUsage,
  waitForScreenSnapIntro
} from './screen-snap-intro-gate'
import {
  hasSeenWelcome,
  isLocalScreenSnapIntroSeen,
  markScreenSnapIntroSeen
} from './screen-snap-intro-persistence'

function fixture() {
  const state: ScreenSnapSettingsState = {
    settings: ScreenSnapSettingsSchema.parse({}),
    shortcutStatus: 'registered',
    permissions: {
      platformSupported: true,
      screenRecording: false,
      accessibility: false,
      screenRecordingRequiresRestart: false
    }
  }
  const api = {
    getSettings: vi.fn(async () => state),
    setSettings: vi.fn(async () => state)
  }
  const present = vi.fn()
  return { api, state, present, arm: () => waitForScreenSnapIntro(api, present) }
}

beforeEach(() => {
  vi.useFakeTimers()
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('requires an existing user, supported desktop, ready workspace, idle picker and unobstructed UI', () => {
  const eligible = {
    supported: true,
    seenWelcome: true,
    ready: true,
    idle: true,
    blocked: false,
    occluded: false
  }
  expect(hasSeenWelcome()).toBe(false)
  localStorage.setItem('cowoo.welcome.seen', 'true')
  expect(hasSeenWelcome()).toBe(true)
  expect(canStartIntro(eligible)).toBe(true)
  for (const [key, enabled] of Object.entries(eligible)) {
    expect(canStartIntro({ ...eligible, [key]: !enabled })).toBe(false)
  }
})

it('requires a new 800 ms quiet period after cancellation and rechecks before display', async () => {
  const { arm, api, present } = fixture()
  const stop = arm()
  await vi.advanceTimersByTimeAsync(799)
  stop()
  arm()
  await vi.advanceTimersByTimeAsync(799)
  expect(present).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(api.getSettings).toHaveBeenCalledTimes(3)
  expect(present).toHaveBeenCalledTimes(1)
})

it('does not display a stale response after a new dialog or picker takes precedence', async () => {
  const { arm, api, state, present } = fixture()
  const stop = arm()
  await vi.advanceTimersByTimeAsync(790)
  let resolve!: (state: ScreenSnapSettingsState) => void
  api.getSettings.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  await vi.advanceTimersByTimeAsync(10)
  stop()
  resolve(state)
  await vi.runAllTimersAsync()
  expect(present).not.toHaveBeenCalled()
})

it('re-arms only after a native TCC window has closed', async () => {
  const { arm, state, present } = fixture()
  arm()
  await vi.advanceTimersByTimeAsync(500)
  state.tccGuideOpen = true
  await vi.advanceTimersByTimeAsync(300)
  state.tccGuideOpen = false
  await vi.advanceTimersByTimeAsync(750 + 799)
  expect(present).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(present).toHaveBeenCalledTimes(1)
})

it.each(['introSeen', 'everUsed', 'disabled', 'unsupported'] as const)(
  'suppresses a late %s result',
  async (reason) => {
    const { arm, state, present } = fixture()
    arm()
    await vi.advanceTimersByTimeAsync(100)
    if (reason === 'disabled') state.settings.enabled = false
    else if (reason === 'unsupported') state.permissions.platformSupported = false
    else state.settings[reason] = true
    await vi.runAllTimersAsync()
    expect(present).not.toHaveBeenCalled()
    if (reason === 'introSeen' || reason === 'everUsed') {
      expect(isLocalScreenSnapIntroSeen()).toBe(true)
      expect(localStorage.getItem('cowoo.screenSnap.' + reason)).toBe('true')
    }
  }
)

it.each(['introSeen', 'everUsed'])('restores native flags from local %s', async (key) => {
  const { arm, api, present } = fixture()
  localStorage.setItem('cowoo.screenSnap.' + key, 'true')
  arm()
  await vi.runAllTimersAsync()
  expect(present).not.toHaveBeenCalled()
  expect(api.setSettings).toHaveBeenCalledWith({ introSeen: true, [key]: true })
})

it('saves dismissal even when one storage layer fails', async () => {
  const { api } = fixture()
  api.setSettings.mockRejectedValueOnce(new Error('read only'))
  markScreenSnapIntroSeen(api)
  expect(isLocalScreenSnapIntroSeen()).toBe(true)
  vi.stubGlobal('localStorage', undefined)
  markScreenSnapIntroSeen(api)
  expect(api.setSettings).toHaveBeenCalledTimes(2)
})

it('mirrors a picker activation after dismissal even if an old idle read arrives later', async () => {
  const { api } = fixture()
  const unsubscribe = vi.fn()
  const onState = vi.fn((_listener: (state: ScreenSnapSessionState) => void) => unsubscribe)
  const changed = vi.fn()
  const stop = observeScreenSnapUsage(
    {
      onState,
      getState: async () => ({ mode: 'idle' }) as ScreenSnapSessionState
    },
    changed
  )
  markScreenSnapIntroSeen(api)
  expect(localStorage.getItem('cowoo.screenSnap.everUsed')).toBeNull()
  onState.mock.calls[0]![0]({ mode: 'picking' } as ScreenSnapSessionState)
  await vi.runAllTimersAsync()
  expect(localStorage.getItem('cowoo.screenSnap.everUsed')).toBe('true')
  expect(changed).toHaveBeenCalledExactlyOnceWith(true)
  stop()
  expect(unsubscribe).toHaveBeenCalledTimes(1)
})
