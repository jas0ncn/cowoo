import type { ScreenSnapBridge, ScreenSnapSettings } from '@cowoo/shared'

type Preferences = Pick<ScreenSnapBridge, 'setSettings'>
const seenKey = 'cowoo.screenSnap.introSeen'
const usedKey = 'cowoo.screenSnap.everUsed'

function readFlag(key: string) {
  try {
    return localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

export function hasSeenWelcome() {
  return readFlag('cowoo.welcome.seen')
}

export function isLocalScreenSnapIntroSeen() {
  return readFlag(seenKey) || readFlag(usedKey)
}

export function mirrorScreenSnapIntro(used = false) {
  try {
    localStorage.setItem(seenKey, 'true')
    if (used) localStorage.setItem(usedKey, 'true')
  } catch {
    // The native settings file remains available if browser storage is disabled.
  }
}

export function markScreenSnapIntroSeen(api?: Preferences) {
  mirrorScreenSnapIntro()
  void api?.setSettings({ introSeen: true }).catch(() => {})
}

export function reconcileScreenSnapIntro(api: Preferences, settings: ScreenSnapSettings) {
  const used = settings.everUsed || readFlag(usedKey)
  if (!settings.introSeen && !used && !isLocalScreenSnapIntroSeen()) return false
  mirrorScreenSnapIntro(used)
  if (!settings.introSeen || (used && !settings.everUsed)) {
    void api.setSettings({ introSeen: true, ...(used && { everUsed: true }) }).catch(() => {})
  }
  return true
}
