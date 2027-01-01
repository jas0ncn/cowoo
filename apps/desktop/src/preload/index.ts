import type { ScreenSnapBridge, TccGuideBridge } from '@cowoo/shared'
import type {
  AppUpdateState,
  BrowserCommandRequest,
  BrowserCommandResult,
  BrowserDevicePreset,
  BrowserDownloadItem,
  BrowserFindResult,
  BrowserSettings,
  BrowserSitePermissionRule,
  BrowserTabState,
  BrowserViewBounds,
  ChromeCookieImportResult,
  ChromeProfilesDiscoveryResult,
  ClearBrowserDataInput,
  DaemonLogExportResult,
  DaemonRuntimeInfo,
  DefaultAppOpenRequest,
  DefaultAppOpenResult,
  DesktopNotificationPayload,
  FileManagerOpenRequest,
  FileManagerOpenResult,
  LocalFileInspection,
  LocalHtmlBrowserOpenRequest,
  LocalHtmlBrowserOpenResult,
  NotificationClick,
  NotificationPermissionStatus,
  PickedBrowserElement,
  RecordBrowserHistoryInput,
  ReleaseNotesState,
  SupportedUiLocale,
  UiLanguage,
  UsageEvent,
  UsageSettings
} from '@cowoo/shared'
import { navigationListener } from './navigation-listener.js'
import type { TelegramBindRequest } from '../shared/telegram-bind.js'
import { screenSnapBridge, tccGuideBridge } from './screen-snap-bridge.js'
import { contextBridge, ipcRenderer, webUtils } from 'electron'

const subscribeSettings = navigationListener<unknown>('open-settings')

export type { LocalFileInspection }

export interface StayAwakeState {
  readonly enabled: boolean
  readonly startedAt: number | null
}

export interface CowooDesktopBridge {
  screenSnap: ScreenSnapBridge
  tccGuide: TccGuideBridge
  platform: NodeJS.Platform
  getUserHomeDirectory(): Promise<string | null>
  getDaemonConnection(): Promise<DaemonRuntimeInfo>
  exportDaemonLog(): Promise<DaemonLogExportResult>
  getUsageSettings(): Promise<UsageSettings>
  setUsageEnabled(enabled: boolean): Promise<UsageSettings>
  recordUsage(event: UsageEvent): void
  pickFolders(options?: { multiple?: boolean; defaultPath?: string }): Promise<string[]>
  setLanguage(language: UiLanguage): Promise<SupportedUiLocale>
  getUpdateState(): Promise<AppUpdateState>
  checkForUpdates(): Promise<AppUpdateState>
  setAutoUpdate(enabled: boolean): Promise<void>
  dismissUpdatePrompt(): Promise<void>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  getReleaseNotesState(): Promise<ReleaseNotesState>
  markMainWindowReady(): Promise<void>
  markReleaseNotesShown(): Promise<boolean>
  skipPendingReleaseNotes(): Promise<void>
  downloadImage(url: string): Promise<void>
  openExternalUrl(url: string): Promise<void>
  tryOpenTelegramBind(request: TelegramBindRequest): Promise<boolean>
  getFilePath(file: File): string
  inspectLocalFiles(paths: readonly string[]): Promise<LocalFileInspection[]>
  revealInFileManager(path: string): Promise<boolean>
  openFileInDefaultApp(request: DefaultAppOpenRequest): Promise<DefaultAppOpenResult>
  openInFileManager(request: FileManagerOpenRequest): Promise<FileManagerOpenResult>
  openHtmlInBrowser(request: LocalHtmlBrowserOpenRequest): Promise<LocalHtmlBrowserOpenResult>
  onOpenSettings(listener: (section?: string) => void): () => void
  onToggleSidebar(listener: () => void): () => void
  onMacFullScreen(listener: (fullScreen: boolean) => void): () => void
  onCloseActiveTab(listener: (payload?: { readonly triggeredAt: number }) => void): () => void
  onUpdateState(listener: (state: AppUpdateState) => void): () => void
  showNotification(payload: DesktopNotificationPayload): Promise<void>
  onNotificationClicked(listener: (payload: NotificationClick) => void): () => void
  getNotificationPermission(): Promise<NotificationPermissionStatus>
  requestNotificationPermission(): Promise<NotificationPermissionStatus>
  getStayAwake(): Promise<StayAwakeState>
  setStayAwake(enabled: boolean): Promise<StayAwakeState>
  onSystemResume(listener: () => void): () => void
  browser: {
    ensureTab(tabId: string, url: string): Promise<BrowserTabState | null>
    navigate(tabId: string, url: string): Promise<BrowserTabState | null>
    goBack(tabId: string): Promise<void>
    goForward(tabId: string): Promise<void>
    reload(tabId: string): Promise<void>
    stop(tabId: string): Promise<void>
    closeTab(tabId: string): Promise<void>
    captureSnapshot(tabId: string): Promise<string | null>
    findInPage(
      tabId: string,
      text: string,
      options?: { forward?: boolean; findNext?: boolean }
    ): Promise<void>
    stopFindInPage(tabId: string): Promise<void>
    print(tabId: string): Promise<void>
    setZoom(tabId: string, factor: number): Promise<number | null>
    setDevicePreset(tabId: string, preset: BrowserDevicePreset): Promise<void>
    startElementPicker(tabId: string): Promise<PickedBrowserElement | null>
    stopElementPicker(tabId: string): Promise<void>
    clearBrowsingData(input: ClearBrowserDataInput): Promise<void>
    syncPolicy(payload: {
      settings: BrowserSettings
      rules: BrowserSitePermissionRule[]
    }): Promise<void>
    getDefaultDownloadDir(): Promise<string>
    pickDownloadDir(): Promise<string | null>
    cancelDownload(id: string): Promise<void>
    listChromeProfiles(customDir?: string): Promise<ChromeProfilesDiscoveryResult>
    pickChromeDataDir(): Promise<string | null>
    openMacPrivacySettings(): Promise<void>
    checkMacFullDiskAccess(): Promise<boolean>
    importChromeCookies(profileId: string, customDir?: string): Promise<ChromeCookieImportResult>
    executeCommand(command: BrowserCommandRequest): Promise<BrowserCommandResult>
    syncLayout(payload: {
      activeTabId: string | null
      bounds: BrowserViewBounds | null
      occluded: boolean
    }): Promise<void>
    onTabState(listener: (state: BrowserTabState) => void): () => void
    onOpenTab(listener: (payload: { url: string; openerTabId: string }) => void): () => void
    onHistoryVisit(listener: (payload: RecordBrowserHistoryInput) => void): () => void
    onFindResult(listener: (result: BrowserFindResult) => void): () => void
    onDownloadUpdated(listener: (item: BrowserDownloadItem) => void): () => void
  }
}

const bridge: CowooDesktopBridge = {
  platform: process.platform,
  screenSnap: screenSnapBridge,
  tccGuide: tccGuideBridge,
  getUserHomeDirectory: () => ipcRenderer.invoke('cowoo:get-user-home-directory'),
  getDaemonConnection: () => ipcRenderer.invoke('cowoo:get-daemon-connection'),
  exportDaemonLog: () => ipcRenderer.invoke('cowoo:export-daemon-log'),
  getUsageSettings: () => ipcRenderer.invoke('cowoo:get-usage-settings'),
  setUsageEnabled: (enabled) => ipcRenderer.invoke('cowoo:set-usage-enabled', enabled),
  recordUsage: (event) => ipcRenderer.send('cowoo:record-usage', event),
  pickFolders: (options) => ipcRenderer.invoke('cowoo:pick-folders', options),
  setLanguage: (language) => ipcRenderer.invoke('cowoo:set-language', language),
  getUpdateState: () => ipcRenderer.invoke('cowoo:get-update-state'),
  checkForUpdates: () => ipcRenderer.invoke('cowoo:check-for-updates'),
  setAutoUpdate: (enabled) => ipcRenderer.invoke('cowoo:set-auto-update', enabled),
  dismissUpdatePrompt: () => ipcRenderer.invoke('cowoo:dismiss-update-prompt'),
  downloadUpdate: () => ipcRenderer.invoke('cowoo:download-update'),
  installUpdate: () => ipcRenderer.invoke('cowoo:install-update'),
  getReleaseNotesState: () => ipcRenderer.invoke('cowoo:get-release-notes-state'),
  markMainWindowReady: () => ipcRenderer.invoke('cowoo:mark-release-notes-ready'),
  markReleaseNotesShown: () => ipcRenderer.invoke('cowoo:mark-release-notes-shown'),
  skipPendingReleaseNotes: () => ipcRenderer.invoke('cowoo:skip-release-notes'),
  downloadImage: (url) => ipcRenderer.invoke('cowoo:download-image', url),
  openExternalUrl: (url) => ipcRenderer.invoke('cowoo:open-external-url', url),
  tryOpenTelegramBind: (request) => ipcRenderer.invoke('cowoo:try-open-telegram-bind', request),
  getFilePath: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  inspectLocalFiles: (paths) => ipcRenderer.invoke('cowoo:inspect-local-files', paths),
  revealInFileManager: (path) => ipcRenderer.invoke('cowoo:reveal-in-file-manager', path),
  openFileInDefaultApp: (request) => ipcRenderer.invoke('cowoo:open-file-in-default-app', request),
  openInFileManager: (request) => ipcRenderer.invoke('cowoo:open-in-file-manager', request),
  openHtmlInBrowser: (request) => ipcRenderer.invoke('cowoo:open-html-in-browser', request),
  onOpenSettings: (listener) =>
    subscribeSettings((section) => listener(typeof section === 'string' ? section : undefined)),
  onToggleSidebar: (listener) => {
    const wrapped = () => listener()
    ipcRenderer.on('cowoo:toggle-sidebar', wrapped)
    return () => ipcRenderer.off('cowoo:toggle-sidebar', wrapped)
  },
  onMacFullScreen: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, fullScreen: boolean) => listener(fullScreen)
    ipcRenderer.on('cowoo:mac-full-screen', wrapped)
    return () => ipcRenderer.off('cowoo:mac-full-screen', wrapped)
  },
  onCloseActiveTab: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload?: unknown) => {
      const triggeredAt =
        payload && typeof payload === 'object' && 'triggeredAt' in payload
          ? (payload as { triggeredAt?: unknown }).triggeredAt
          : undefined
      listener(typeof triggeredAt === 'number' ? { triggeredAt } : undefined)
    }
    ipcRenderer.on('cowoo:close-active-tab', wrapped)
    return () => ipcRenderer.off('cowoo:close-active-tab', wrapped)
  },
  onUpdateState: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, state: AppUpdateState) => listener(state)
    ipcRenderer.on('cowoo:update-state', wrapped)
    return () => ipcRenderer.off('cowoo:update-state', wrapped)
  },
  showNotification: (payload) => ipcRenderer.invoke('cowoo:show-notification', payload),
  onNotificationClicked: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: NotificationClick) =>
      listener(payload)
    ipcRenderer.on('cowoo:notification-clicked', wrapped)
    return () => ipcRenderer.off('cowoo:notification-clicked', wrapped)
  },
  getNotificationPermission: () => ipcRenderer.invoke('cowoo:get-notification-permission'),
  requestNotificationPermission: () => ipcRenderer.invoke('cowoo:request-notification-permission'),
  getStayAwake: () => ipcRenderer.invoke('cowoo:get-stay-awake'),
  setStayAwake: (enabled) => ipcRenderer.invoke('cowoo:set-stay-awake', enabled),
  onSystemResume: (listener) => {
    const wrapped = () => listener()
    ipcRenderer.on('cowoo:system-resume', wrapped)
    return () => ipcRenderer.off('cowoo:system-resume', wrapped)
  },
  browser: {
    ensureTab: (tabId, url) => ipcRenderer.invoke('cowoo:browser-ensure-tab', tabId, url),
    navigate: (tabId, url) => ipcRenderer.invoke('cowoo:browser-navigate', tabId, url),
    goBack: (tabId) => ipcRenderer.invoke('cowoo:browser-go-back', tabId),
    goForward: (tabId) => ipcRenderer.invoke('cowoo:browser-go-forward', tabId),
    reload: (tabId) => ipcRenderer.invoke('cowoo:browser-reload', tabId),
    stop: (tabId) => ipcRenderer.invoke('cowoo:browser-stop', tabId),
    closeTab: (tabId) => ipcRenderer.invoke('cowoo:browser-close-tab', tabId),
    captureSnapshot: (tabId) => ipcRenderer.invoke('cowoo:browser-capture-snapshot', tabId),
    findInPage: (tabId, text, options) =>
      ipcRenderer.invoke('cowoo:browser-find-in-page', tabId, text, options),
    stopFindInPage: (tabId) => ipcRenderer.invoke('cowoo:browser-stop-find-in-page', tabId),
    print: (tabId) => ipcRenderer.invoke('cowoo:browser-print', tabId),
    setZoom: (tabId, factor) => ipcRenderer.invoke('cowoo:browser-set-zoom', tabId, factor),
    setDevicePreset: (tabId, preset) =>
      ipcRenderer.invoke('cowoo:browser-set-device-preset', tabId, preset),
    startElementPicker: (tabId) => ipcRenderer.invoke('cowoo:browser-start-element-picker', tabId),
    stopElementPicker: (tabId) => ipcRenderer.invoke('cowoo:browser-stop-element-picker', tabId),
    clearBrowsingData: (input) => ipcRenderer.invoke('cowoo:browser-clear-data', input),
    syncPolicy: (payload) => ipcRenderer.invoke('cowoo:browser-sync-policy', payload),
    getDefaultDownloadDir: () => ipcRenderer.invoke('cowoo:browser-get-default-download-dir'),
    pickDownloadDir: () => ipcRenderer.invoke('cowoo:browser-pick-download-dir'),
    cancelDownload: (id) => ipcRenderer.invoke('cowoo:browser-cancel-download', id),
    listChromeProfiles: (customDir) =>
      ipcRenderer.invoke('cowoo:browser-list-chrome-profiles', customDir),
    pickChromeDataDir: () => ipcRenderer.invoke('cowoo:browser-pick-chrome-dir'),
    openMacPrivacySettings: () => ipcRenderer.invoke('cowoo:browser-open-mac-privacy-settings'),
    checkMacFullDiskAccess: () => ipcRenderer.invoke('cowoo:browser-check-mac-full-disk-access'),
    importChromeCookies: (profileId, customDir) =>
      ipcRenderer.invoke('cowoo:browser-import-chrome-cookies', profileId, customDir),
    executeCommand: (command) => ipcRenderer.invoke('cowoo:browser-execute-command', command),
    syncLayout: (payload) => ipcRenderer.invoke('cowoo:browser-sync-layout', payload),
    onTabState: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, state: BrowserTabState) => listener(state)
      ipcRenderer.on('cowoo:browser-tab-state', wrapped)
      return () => ipcRenderer.off('cowoo:browser-tab-state', wrapped)
    },
    onOpenTab: (listener) => {
      const wrapped = (
        _event: Electron.IpcRendererEvent,
        payload: { url: string; openerTabId: string }
      ) => listener(payload)
      ipcRenderer.on('cowoo:browser-open-tab', wrapped)
      return () => ipcRenderer.off('cowoo:browser-open-tab', wrapped)
    },
    onHistoryVisit: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, payload: RecordBrowserHistoryInput) =>
        listener(payload)
      ipcRenderer.on('cowoo:browser-history-visit', wrapped)
      return () => ipcRenderer.off('cowoo:browser-history-visit', wrapped)
    },
    onFindResult: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, result: BrowserFindResult) =>
        listener(result)
      ipcRenderer.on('cowoo:browser-find-result', wrapped)
      return () => ipcRenderer.off('cowoo:browser-find-result', wrapped)
    },
    onDownloadUpdated: (listener) => {
      const wrapped = (_event: Electron.IpcRendererEvent, item: BrowserDownloadItem) =>
        listener(item)
      ipcRenderer.on('cowoo:browser-download-updated', wrapped)
      return () => ipcRenderer.off('cowoo:browser-download-updated', wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('cowooDesktop', bridge)
