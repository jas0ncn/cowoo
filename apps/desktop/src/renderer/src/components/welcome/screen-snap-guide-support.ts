import type { ScreenSnapPermissions } from '@cowoo/shared'

export function isWebDesktopShim() {
  return Boolean(window.cowooDesktop?.getDaemonWebSocketUrl)
}

export function isScreenSnapGuideSupported() {
  if (isWebDesktopShim()) {
    return import.meta.env.DEV && new URLSearchParams(window.location.search).has('screenSnapGuide')
  }
  return window.cowooDesktop?.platform === 'darwin'
}

const intro = ['workspace', 'team', 'relay', 'files'] as const
const standard = [...intro, 'permissions'] as const
const withSnap = [...intro, 'screenSnap', 'permissions'] as const

export function welcomePages(supported: boolean) {
  return supported ? withSnap : standard
}

export type WelcomePage = Exclude<(typeof withSnap)[number], 'permissions'>

export function getScreenSnapPermissionReadiness(permissions: ScreenSnapPermissions) {
  const capture = permissions.screenRecording && !permissions.screenRecordingRequiresRestart
  if (!capture) return 'screen-capture'
  if (!permissions.accessibility) return 'accessibility'
  return 'ready'
}
