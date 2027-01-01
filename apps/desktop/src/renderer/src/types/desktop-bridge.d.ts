import type { ScreenSnapBridge, TccGuideBridge } from '@cowoo/shared'
import type { TelegramBindRequest } from '../../../shared/telegram-bind.js'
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
  getDaemonWebSocketUrl?(): string
  getDaemonConnection(): Promise<DaemonRuntimeInfo>
  exportDaemonLog?(): Promise<DaemonLogExportResult>
  getUsageSettings(): Promise<UsageSettings>
  setUsageEnabled(enabled: boolean): Promise<UsageSettings>
  recordUsage(event: UsageEvent): void
  readonly isWebMode?: boolean
  pickFolders?(options?: { multiple?: boolean; defaultPath?: string }): Promise<string[]>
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
  tryOpenTelegramBind?(request: TelegramBindRequest): Promise<boolean>
  getFilePath(file: File): string
  inspectLocalFiles(paths: readonly string[]): Promise<LocalFileInspection[]>
  revealInFileManager?(path: string): Promise<boolean>
  openInFileManager?(request: FileManagerOpenRequest): Promise<FileManagerOpenResult>
  openHtmlInBrowser?(request: LocalHtmlBrowserOpenRequest): Promise<LocalHtmlBrowserOpenResult>
  openFileInDefaultApp?(request: DefaultAppOpenRequest): Promise<DefaultAppOpenResult>
  onOpenSettings(listener: (section?: string) => void): () => void
  onToggleSidebar(listener: () => void): () => void
  onMacFullScreen(listener: (fullScreen: boolean) => void): () => void
  onCloseActiveTab(listener: (payload?: { readonly triggeredAt: number }) => void): () => void
  onUpdateState(listener: (state: AppUpdateState) => void): () => void
  showNotification(payload: DesktopNotificationPayload): Promise<void>
  onNotificationClicked(listener: (payload: NotificationClick) => void): () => void
  getNotificationPermission(): Promise<NotificationPermissionStatus>
  requestNotificationPermission(): Promise<NotificationPermissionStatus>
  getStayAwake?(): Promise<StayAwakeState>
  setStayAwake?(enabled: boolean): Promise<StayAwakeState>
  onSystemResume(listener: () => void): () => void
  browser?: {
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

declare global {
  interface Window {
    cowooDesktop?: CowooDesktopBridge
  }
}
