import type {
  ScreenSnapCandidate,
  ScreenSnapFocus,
  ScreenSnapActivity,
  ScreenSnapRecentSession,
  ScreenSnapPermissions,
  ScreenSnapRect,
  ScreenSnapScrollPreview,
  ScreenSnapSessionState,
  ScreenSnapSettings,
  ScreenSnapShortcutStatus,
  ScreenSnapTarget,
  TccGuideState,
  TccPermissionKind
} from './screen-snap-schema.js'
import type { SupportedUiLocale } from '../i18n/ui-locale.js'

export type ScreenSnapPoint = Pick<ScreenSnapRect, 'x' | 'y'>
export type ScreenSnapHover = {
  id: number
  blockedSelf: boolean
  defaultIndex?: number
  scores?: number[]
  refine?: boolean
  candidates: ScreenSnapCandidate[]
  bounds: ScreenSnapRect
}
export type ScreenSnapLock = {
  sample?: number
  depth?: number
  region?: ScreenSnapRect
  point?: ScreenSnapPoint
  start?: ScreenSnapPoint
}
export type ScreenSnapSettingsState = {
  settings: ScreenSnapSettings
  shortcutStatus: ScreenSnapShortcutStatus
  permissions: ScreenSnapPermissions
  tccGuideOpen?: boolean
}
export type ScreenSnapRead = { threadId: string; at: number; messageId: string }

export interface ScreenSnapBridge {
  getState(): Promise<ScreenSnapSessionState>
  rendererFailed(): void
  registerSession(id: number, session: ScreenSnapRecentSession): Promise<void>
  syncRecentActivity(activity: ScreenSnapActivity[]): Promise<void>
  recallSession(threadId: string): Promise<void>
  onState(listener: (state: ScreenSnapSessionState) => void): () => void
  onScrollPreview(listener: (preview: ScreenSnapScrollPreview) => void): () => void
  onDisplay(listener: () => void): () => void
  onHoverClear(listener: () => void): () => void
  stepDepth(delta: number): Promise<void>
  setDraftPresent(present: boolean): Promise<void>
  panelHover(hover: boolean): Promise<void>
  onDepth(listener: (delta: number) => void): () => void
  onLanguage(listener: (locale: SupportedUiLocale) => void): () => void
  hover(point: ScreenSnapPoint): Promise<ScreenSnapHover | null>
  lock(request: ScreenSnapLock): Promise<void>
  startMarquee(): Promise<void>
  setMarqueeRect(rect: ScreenSnapRect, start?: ScreenSnapPoint): Promise<void>
  confirmMarquee(): Promise<void>
  startScrollCapture(): Promise<void>
  finishScrollCapture(allowPartial?: boolean): Promise<void>
  cancelScrollCapture(): Promise<void>
  setScrollToolbarHover(hover: boolean, rect?: ScreenSnapRect): Promise<void>
  pick(): Promise<void>
  cancel(): Promise<void>
  close(): Promise<void>
  beginSubmit(): Promise<number | null>
  finishSubmit(id: number, sent: boolean, target?: ScreenSnapFocus): Promise<void>
  fitContent(height: number): Promise<void>
  clearCapture(): Promise<void>
  getCapture(id: string): Promise<{ base64: string; mimeType: 'image/png' | 'image/jpeg' } | null>
  getAppIcon(id: string): Promise<string | null>
  getHoverAppIcon(pid: number): Promise<string | null>
  getSettings(): Promise<ScreenSnapSettingsState>
  setSettings(patch: Partial<ScreenSnapSettings>): Promise<ScreenSnapSettingsState>
  recordShortcut(active: boolean): Promise<void>
  syncWorkspaceContext(target: ScreenSnapTarget | null): Promise<void>
  getWorkspaceContext(): Promise<ScreenSnapTarget | null>
  openInMainWindow(payload: ScreenSnapFocus): Promise<void>
  syncMainSession(payload: ScreenSnapFocus): Promise<void>
  onSyncThreadSilent(listener: (payload: ScreenSnapFocus) => void): () => void
  onFocusThread(listener: (payload: ScreenSnapFocus) => void): () => void
  markThreadRead(payload: ScreenSnapRead): Promise<boolean>
  onThreadRead(listener: (payload: ScreenSnapRead) => void): () => void
}

export interface TccGuideBridge {
  getState(): Promise<TccGuideState | null>
  onState(listener: (state: TccGuideState) => void): () => void
  open(kind: TccPermissionKind, fromPicker?: boolean): Promise<void>
  startAppDrag(): void
  reveal(): Promise<void>
  close(): Promise<void>
  restart(): Promise<void>
}
