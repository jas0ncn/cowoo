import type { ScreenSnapSettingsState } from '@cowoo/shared'
import type { SettingsSectionId } from '@/state/ui-shell-store'
import { isWebDesktopShim } from '../welcome/screen-snap-guide-support'

export function hasNativeScreenSnap() {
  const bridge = window.cowooDesktop
  return bridge?.platform === 'darwin' && !isWebDesktopShim() && !!bridge.screenSnap?.getSettings
}

export function resolveSettingsNavigation(
  requested: SettingsSectionId,
  native: boolean,
  value: ScreenSnapSettingsState | null | undefined
) {
  // Keep a shortcut deep link pending until the first native response arrives.
  const pending = native && value === undefined
  const showScreenSnap = native && value?.permissions.platformSupported === true
  const fallback = requested === 'screenSnap' && !pending && !showScreenSnap
  const activeSection: SettingsSectionId = fallback ? 'appearance' : requested
  return { activeSection, showScreenSnap }
}
