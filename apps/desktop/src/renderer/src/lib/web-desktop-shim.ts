import { createWebScreenSnapShim } from './web-screen-snap-shim'
import {
  createInitialAppUpdateState,
  DaemonRuntimeInfoSchema,
  resolveUiLocale
} from '@cowoo/shared'

export class NativeFolderPickerUnavailableError extends Error {}
function noop() {}
async function asyncNoop() {}
function subscribe() {
  return noop
}

const getUpdateState = async () =>
  createInitialAppUpdateState(import.meta.env.VITE_COWOO_VERSION || '0.0.1')
const getReleaseNotesState = async () => ({ current: null, pending: null })
const getUsageSettings = async () => ({ available: false, enabled: false })
const getNotificationPermission = async () => 'unsupported' as const

export function installWebDesktopShimIfNeeded(): void {
  if (
    typeof window === 'undefined' ||
    window.cowooDesktop ||
    !import.meta.env.DEV ||
    import.meta.env.VITE_COWOO_WEB_MODE !== '1'
  ) {
    return
  }

  const platform = navigator.platform
  document.documentElement.classList.add('mac-full-screen')
  window.cowooDesktop = {
    ...createWebScreenSnapShim(),
    isWebMode: true,
    async pickFolders(options) {
      const response = await fetch('/__cowoo/pick-folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          multiple: options?.multiple ?? false,
          defaultPath: options?.defaultPath
        })
      }).catch(() => null)
      if (response?.status === 409) return []
      if (!response?.ok) throw new NativeFolderPickerUnavailableError()
      const result = await response.json()
      if (!result.supported || !Array.isArray(result.paths))
        throw new NativeFolderPickerUnavailableError()
      return result.paths
    },
    platform: /mac/i.test(platform) ? 'darwin' : /win/i.test(platform) ? 'win32' : 'linux',
    async getDaemonConnection() {
      const response = await fetch('/__cowoo/daemon', { cache: 'no-store' })
      if (!response.ok) throw new Error(`Web Mode connection failed (${response.status}).`)
      return DaemonRuntimeInfoSchema.parse(await response.json())
    },
    getDaemonWebSocketUrl: () => '/__cowoo/ws',
    async openExternalUrl(input) {
      const url = URL.parse(input)
      if (url?.protocol === 'http:' || url?.protocol === 'https:') {
        window.open(url.href, '_blank', 'noopener,noreferrer')
      }
    },
    setLanguage: async (language) => resolveUiLocale(language, navigator.language),
    getUpdateState,
    checkForUpdates: getUpdateState,
    getUsageSettings,
    setUsageEnabled: getUsageSettings,
    getNotificationPermission,
    requestNotificationPermission: getNotificationPermission,
    getUserHomeDirectory: async () => null,
    getFilePath: () => '',
    inspectLocalFiles: async () => [],
    onOpenSettings: subscribe,
    onToggleSidebar: subscribe,
    onMacFullScreen: subscribe,
    onCloseActiveTab: subscribe,
    onUpdateState: subscribe,
    onNotificationClicked: subscribe,
    onSystemResume: subscribe,
    recordUsage: noop,
    setAutoUpdate: asyncNoop,
    dismissUpdatePrompt: asyncNoop,
    downloadUpdate: asyncNoop,
    installUpdate: asyncNoop,
    getReleaseNotesState,
    markMainWindowReady: asyncNoop,
    markReleaseNotesShown: async () => false,
    skipPendingReleaseNotes: asyncNoop,
    downloadImage: asyncNoop,
    showNotification: asyncNoop
  }
}
