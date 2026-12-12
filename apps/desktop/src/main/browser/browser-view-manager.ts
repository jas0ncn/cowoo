import {
  writeDiagnosticLog,
  formatBrowserDisplayHost,
  normalizeBrowserUrl,
  type BrowserDevicePreset,
  type BrowserTabState,
  type BrowserViewBounds,
  type ClearBrowserDataInput,
  type PickedBrowserElement
} from '@cowoo/shared'
import { type BrowserWindow, session, WebContentsView } from 'electron'
import { applyDevicePreset, clearBrowserSessionData } from './browser-session-actions.js'
import { runElementPickerOnView, stopElementPickerOnView } from './element-picker-controller.js'
import { BrowserViewExpiry } from './browser-view-expiry.js'
import { attachCloseTabShortcutListener } from '../menu/close-tab-shortcut.js'

export const BROWSER_PARTITION = 'persist:cowoo-browser'

interface ManagedBrowserTab {
  readonly tabId: string
  readonly view: WebContentsView
  state: BrowserTabState
}

export interface BrowserLayoutSyncPayload {
  readonly activeTabId: string | null
  readonly bounds: BrowserViewBounds | null
  readonly occluded: boolean
}

export class BrowserViewManager {
  private readonly tabs = new Map<string, ManagedBrowserTab>()
  private readonly expiry = new BrowserViewExpiry((id) => this.closeTab(id))
  private readonly consoleLogs = new Map<string, string[]>()
  private readonly pickingTabs = new Set<string>()
  private mountedTabId: string | null = null
  private lastLayout: BrowserLayoutSyncPayload = {
    activeTabId: null,
    bounds: null,
    occluded: false
  }

  constructor(
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly options?: { readonly onCloseActiveTab?: () => void }
  ) {}

  getSession(): Electron.Session {
    return session.fromPartition(BROWSER_PARTITION)
  }

  ensureTab(tabId: string, rawUrl: string): BrowserTabState | null {
    if (this.expiry.isExpired(tabId)) return null
    const existing = this.tabs.get(tabId)
    if (existing) {
      return existing.state
    }

    const normalized = normalizeBrowserUrl(rawUrl) ?? 'https://example.com/'
    const view = new WebContentsView({
      webPreferences: {
        partition: BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    const initialHost = formatBrowserDisplayHost(normalized)
    const entry: ManagedBrowserTab = {
      tabId,
      view,
      state: {
        tabId,
        url: normalized,
        title: initialHost.host,
        faviconUrl: null,
        isLoading: true,
        canGoBack: false,
        canGoForward: false,
        isSecure: initialHost.isSecure,
        zoomFactor: 1,
        devicePreset: 'desktop'
      }
    }

    this.tabs.set(tabId, entry)
    if (this.lastLayout.activeTabId !== tabId) this.expiry.markInactive(tabId)
    this.attachWebContentsListeners(entry)
    void view.webContents.loadURL(normalized)
    this.emitTabState(entry.state)
    return entry.state
  }

  getTabState(tabId: string): BrowserTabState | null {
    return this.tabs.get(tabId)?.state ?? null
  }

  listTabs(): BrowserTabState[] {
    return Array.from(this.tabs.values(), (entry) => entry.state)
  }

  getActiveOrFirstTabId(preferredTabId?: string): string | null {
    if (preferredTabId) return this.tabs.has(preferredTabId) ? preferredTabId : null
    if (this.mountedTabId && this.tabs.has(this.mountedTabId)) return this.mountedTabId
    if (this.lastLayout.activeTabId && this.tabs.has(this.lastLayout.activeTabId)) {
      return this.lastLayout.activeTabId
    }
    return this.tabs.keys().next().value ?? null
  }

  getWebContents(tabId: string): Electron.WebContents | null {
    return this.activeWebContents(tabId)
  }

  getConsoleLogs(tabId: string): string[] {
    return [...(this.consoleLogs.get(tabId) ?? [])]
  }

  navigate(tabId: string, rawUrl: string): BrowserTabState | null {
    const normalized = normalizeBrowserUrl(rawUrl)
    if (!normalized) return this.tabs.get(tabId)?.state ?? null

    const entry = this.tabs.get(tabId)
    if (!entry) {
      return this.ensureTab(tabId, normalized)
    }

    void entry.view.webContents.loadURL(normalized)
    return entry.state
  }

  private activeWebContents(tabId: string): Electron.WebContents | null {
    const wc = this.tabs.get(tabId)?.view.webContents
    return wc && !wc.isDestroyed() ? wc : null
  }

  goBack(tabId: string): void {
    const wc = this.activeWebContents(tabId)
    if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
  }

  goForward(tabId: string): void {
    const wc = this.activeWebContents(tabId)
    if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
  }

  reload(tabId: string): void {
    this.activeWebContents(tabId)?.reload()
  }

  stop(tabId: string): void {
    this.activeWebContents(tabId)?.stop()
  }

  findInPage(
    tabId: string,
    text: string,
    options?: { forward?: boolean; findNext?: boolean }
  ): void {
    const wc = this.activeWebContents(tabId)
    if (!wc) return
    const query = text.trim()
    if (!query) {
      wc.stopFindInPage('clearSelection')
      this.sendToRenderer('cowoo:browser-find-result', {
        tabId,
        activeMatchOrdinal: 0,
        matches: 0,
        finalUpdate: true
      })
      return
    }
    wc.findInPage(query, {
      forward: options?.forward ?? true,
      findNext: options?.findNext ?? false
    })
  }

  stopFindInPage(tabId: string): void {
    this.activeWebContents(tabId)?.stopFindInPage('clearSelection')
  }

  print(tabId: string): void {
    this.activeWebContents(tabId)?.print({})
  }

  setZoomFactor(tabId: string, rawFactor: number): number | null {
    const entry = this.tabs.get(tabId)
    if (!entry || entry.view.webContents.isDestroyed()) return null
    const clamped = Math.min(3, Math.max(0.25, Math.round(rawFactor * 100) / 100))
    entry.view.webContents.setZoomFactor(clamped)
    entry.state = { ...entry.state, zoomFactor: clamped }
    this.emitTabState(entry.state)
    return clamped
  }

  setDevicePreset(tabId: string, preset: BrowserDevicePreset): void {
    const entry = this.tabs.get(tabId)
    if (!entry || entry.view.webContents.isDestroyed()) return
    applyDevicePreset(entry.view.webContents, preset)
    entry.state = { ...entry.state, devicePreset: preset }
    this.emitTabState(entry.state)
  }

  async startElementPicker(tabId: string): Promise<PickedBrowserElement | null> {
    const view = this.tabs.get(tabId)?.view
    if (!view) return null
    this.pickingTabs.add(tabId)
    try {
      return await runElementPickerOnView(tabId, view)
    } finally {
      this.pickingTabs.delete(tabId)
    }
  }

  stopElementPicker(tabId: string): void {
    this.pickingTabs.delete(tabId)
    const view = this.tabs.get(tabId)?.view
    if (view) stopElementPickerOnView(view)
  }

  clearBrowsingData(input: ClearBrowserDataInput): Promise<void> {
    return clearBrowserSessionData(this.getSession(), input)
  }

  async captureSnapshot(tabId: string): Promise<string | null> {
    const wc = this.tabs.get(tabId)?.view.webContents
    if (!wc || wc.isDestroyed()) return null
    try {
      const image = await wc.capturePage()
      if (image.isEmpty()) return null
      return image.toDataURL()
    } catch {
      return null
    }
  }

  syncLayout(payload: BrowserLayoutSyncPayload): void {
    const previous = this.lastLayout.activeTabId
    if (previous !== payload.activeTabId) {
      if (previous && this.tabs.has(previous)) this.expiry.markInactive(previous)
      if (payload.activeTabId) this.expiry.reset(payload.activeTabId)
    }
    this.lastLayout = payload
    const win = this.getMainWindow()
    if (!win || win.isDestroyed()) return

    const shouldShow =
      !payload.occluded &&
      payload.activeTabId !== null &&
      payload.bounds !== null &&
      payload.bounds.width >= 1 &&
      payload.bounds.height >= 1

    const nextEntry = shouldShow && payload.activeTabId ? this.tabs.get(payload.activeTabId) : null

    if (this.mountedTabId && this.mountedTabId !== (nextEntry?.tabId ?? null)) {
      const prev = this.tabs.get(this.mountedTabId)
      if (prev) {
        win.contentView.removeChildView(prev.view)
      }
      this.mountedTabId = null
    }

    if (!nextEntry || !payload.bounds) return

    if (this.mountedTabId !== nextEntry.tabId) {
      win.contentView.addChildView(nextEntry.view)
      this.mountedTabId = nextEntry.tabId
    }

    nextEntry.view.setBounds({
      x: Math.round(payload.bounds.x),
      y: Math.round(payload.bounds.y),
      width: Math.round(payload.bounds.width),
      height: Math.round(payload.bounds.height)
    })
  }

  closeTab(tabId: string): void {
    this.expiry.reset(tabId)
    const entry = this.tabs.get(tabId)
    if (!entry) return
    if (this.pickingTabs.delete(tabId)) stopElementPickerOnView(entry.view)

    const win = this.getMainWindow()
    const wasMounted = this.mountedTabId === tabId
    if (wasMounted) {
      if (win && !win.isDestroyed()) win.contentView.removeChildView(entry.view)
      this.mountedTabId = null
    }

    this.tabs.delete(tabId)
    this.consoleLogs.delete(tabId)
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close()
    // Return keyboard focus to the main window only when closing the active view while focused.
    if (wasMounted && win && !win.isDestroyed() && win.isFocused()) win.webContents.focus()
  }

  dispose(): void {
    for (const id of this.tabs.keys()) this.closeTab(id)
    this.expiry.dispose()
    this.mountedTabId = null
    this.lastLayout = { activeTabId: null, bounds: null, occluded: false }
  }

  private attachWebContentsListeners(entry: ManagedBrowserTab): void {
    const { webContents } = entry.view
    attachCloseTabShortcutListener(webContents, () => this.options?.onCloseActiveTab?.())

    webContents.setWindowOpenHandler(({ url }) => {
      const normalized = normalizeBrowserUrl(url)
      if (normalized) {
        this.sendToRenderer('cowoo:browser-open-tab', { url: normalized, openerTabId: entry.tabId })
      }
      return { action: 'deny' }
    })

    const syncNavigationState = (patch: Partial<BrowserTabState> = {}): void => {
      if (webContents.isDestroyed() || this.tabs.get(entry.tabId) !== entry) return
      const currentUrl = webContents.getURL() || entry.state.url
      const { host, isSecure } = formatBrowserDisplayHost(currentUrl)
      const currentTitle = webContents.getTitle() || entry.state.title || host
      entry.state = {
        ...entry.state,
        url: currentUrl,
        title: currentTitle,
        isSecure,
        canGoBack: webContents.navigationHistory.canGoBack(),
        canGoForward: webContents.navigationHistory.canGoForward(),
        zoomFactor: webContents.getZoomFactor(),
        ...patch
      }
      this.emitTabState(entry.state)
    }

    webContents.on('did-start-loading', () => syncNavigationState({ isLoading: true }))
    webContents.on('did-stop-loading', () => syncNavigationState({ isLoading: false }))

    const recordVisit = (url: string): void => {
      const normalized = normalizeBrowserUrl(url)
      if (!normalized) return
      this.sendToRenderer('cowoo:browser-history-visit', {
        url: normalized,
        title: webContents.getTitle() || formatBrowserDisplayHost(normalized).host,
        faviconUrl: entry.state.faviconUrl
      })
    }

    webContents.on('did-navigate', (_event, url) => {
      syncNavigationState({ url })
      recordVisit(url)
    })

    webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return
      syncNavigationState({ url })
      recordVisit(url)
    })

    webContents.on('page-title-updated', (_event, title) => syncNavigationState({ title }))
    webContents.on('page-favicon-updated', (_event, favicons) =>
      syncNavigationState({ faviconUrl: favicons[0] ?? null })
    )

    webContents.on('did-fail-load', (_event, errorCode, _desc, _url, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return
      writeDiagnosticLog(console.warn, 'browser', 'main_frame_load_failed', { errorCode })
      syncNavigationState({ isLoading: false })
    })

    webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
      writeDiagnosticLog(console.error, 'browser', 'tab_renderer_exited', { reason, exitCode })
    })

    webContents.on('found-in-page', (_event, result) => {
      this.sendToRenderer('cowoo:browser-find-result', {
        tabId: entry.tabId,
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
        finalUpdate: result.finalUpdate
      })
    })

    webContents.on('console-message', (event) => {
      const list = this.consoleLogs.get(entry.tabId) ?? []
      list.push(`[${event.level}] ${event.message}`)
      if (list.length > 100) list.shift()
      this.consoleLogs.set(entry.tabId, list)
    })

    // Re-apply layout if this tab became active before its view was created.
    if (this.lastLayout.activeTabId === entry.tabId) {
      this.syncLayout(this.lastLayout)
    }
  }

  private emitTabState(state: BrowserTabState): void {
    this.sendToRenderer('cowoo:browser-tab-state', state)
  }

  private sendToRenderer(channel: string, payload: unknown): void {
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}
