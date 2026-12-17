import type {
  ScreenSnapBridge,
  ScreenSnapSessionState,
  ScreenSnapSettingsState
} from '@cowoo/shared'
import { mirrorScreenSnapIntro, reconcileScreenSnapIntro } from './screen-snap-intro-persistence'

export type IntroConditions = {
  supported: boolean
  seenWelcome: boolean
  ready: boolean
  idle: boolean
  blocked: boolean
  occluded: boolean
}

export function canStartIntro(check: IntroConditions) {
  return (
    check.supported &&
    check.seenWelcome &&
    check.ready &&
    check.idle &&
    !check.blocked &&
    !check.occluded
  )
}

// Re-read on both sides of the quiet period. Main may open a TCC panel
// without changing any renderer store.
export function waitForScreenSnapIntro(
  api: Pick<ScreenSnapBridge, 'getSettings' | 'setSettings'>,
  present: (value: ScreenSnapSettingsState) => void
) {
  let cancelled = false
  let timer: ReturnType<typeof setTimeout>
  async function check(settled: boolean) {
    const value = await api.getSettings().catch(() => null)
    if (cancelled || !value || !value.permissions.platformSupported) return
    if (reconcileScreenSnapIntro(api, value.settings) || !value.settings.enabled) return
    if (value.tccGuideOpen) {
      timer = setTimeout(() => void check(false), 750)
    } else if (!settled) {
      timer = setTimeout(() => void check(true), 800)
    } else {
      present(value)
    }
  }
  void check(false)
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}

export function observeScreenSnapUsage(
  api: Pick<ScreenSnapBridge, 'onState' | 'getState'>,
  onChange: (active: boolean) => void
) {
  let received = false
  let stopped = false
  function update(state: ScreenSnapSessionState) {
    if (stopped) return
    received = true
    const active = state.mode !== 'idle'
    if (active) {
      mirrorScreenSnapIntro(true)
      stop()
    }
    onChange(active)
  }
  const unsubscribe = api.onState(update)
  function stop() {
    if (stopped) return
    stopped = true
    unsubscribe()
  }
  void api
    .getState()
    .then((state) => {
      if (!received) update(state)
    })
    .catch(() => {})
  return stop
}
