import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsBrowserOccluded } from '@/state/browser-occlusion'
import { useBrowserStore } from '@/state/browser-store'
import { currentSidebarKey } from '@/state/sidebar-context'
import { useUiShellStore } from '@/state/ui-shell-store'
import type { WorkspaceBrowserTab } from '@/state/workspace-tool-tabs'
import {
  insertPickedElementIntoComposer,
  insertScreenshotIntoComposer
} from './browser-composer-insert'
import { BrowserClearDataDialog } from './BrowserClearDataDialog'
import { BrowserDownloadsDialog } from './BrowserDownloadsDialog'
import { BrowserFindBar } from './BrowserFindBar'
import { BrowserHistoryDialog } from './BrowserHistoryDialog'
import { BrowserOverflowMenu } from './BrowserOverflowMenu'
import { BrowserToolbar } from './BrowserToolbar'
import { ChromeCookieImportDialog } from './ChromeCookieImportDialog'

interface BrowserPanelProps {
  readonly tab: WorkspaceBrowserTab
  readonly active: boolean
  readonly occluded: boolean
}

type BrowserDialog = 'downloads' | 'cookies' | 'history' | 'clearData'

interface BrowserFindState {
  readonly open: boolean
  readonly query: string
  readonly active: number
  readonly total: number
}

const CLOSED_FIND: BrowserFindState = { open: false, query: '', active: 0, total: 0 }

export function BrowserPanel({ tab, active, occluded }: BrowserPanelProps) {
  const { t } = useTranslation()
  const viewportRef = useRef<HTMLDivElement>(null)
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null)
  const [pickingElement, setPickingElement] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [find, setFind] = useState<BrowserFindState>(CLOSED_FIND)
  const [activeDialog, setActiveDialog] = useState<BrowserDialog | null>(null)

  const liveState = useBrowserStore((s) => s.tabStates[tab.tabId])
  const globalOccluded = useIsBrowserOccluded()
  const browserApi = window.cowooDesktop?.browser
  const effectiveOccluded = occluded || globalOccluded

  const currentUrl = liveState?.url ?? tab.url
  const isLoading = liveState?.isLoading ?? false
  const canGoBack = liveState?.canGoBack ?? false
  const canGoForward = liveState?.canGoForward ?? false
  const zoomFactor = liveState?.zoomFactor ?? 1
  const devicePreset = liveState?.devicePreset ?? 'desktop'

  useEffect(() => {
    if (!browserApi) return
    void browserApi.ensureTab(tab.tabId, tab.url)
  }, [browserApi, tab.tabId, tab.url])

  useEffect(() => {
    if (!browserApi) return
    return browserApi.onFindResult((result) => {
      if (result.tabId === tab.tabId) {
        setFind((prev) => ({ ...prev, active: result.activeMatchOrdinal, total: result.matches }))
      }
    })
  }, [browserApi, tab.tabId])

  const syncBounds = useCallback(() => {
    if (!browserApi || !active) return
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect || rect.width < 1 || rect.height < 1) {
      void browserApi.syncLayout({ activeTabId: tab.tabId, bounds: null, occluded: true })
      return
    }
    void browserApi.syncLayout({
      activeTabId: tab.tabId,
      bounds: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      occluded: effectiveOccluded
    })
  }, [active, browserApi, effectiveOccluded, tab.tabId])

  // Detach the native view only when this tab is deactivated or unmounted.
  useLayoutEffect(() => {
    if (!browserApi || !active) return
    return () => {
      void browserApi.syncLayout({ activeTabId: null, bounds: null, occluded: true })
    }
  }, [active, browserApi])

  useLayoutEffect(() => {
    if (!browserApi || !active) return
    if (effectiveOccluded) {
      let cancelled = false
      void browserApi.captureSnapshot(tab.tabId).then((dataUrl) => {
        if (!cancelled) setSnapshotUrl(dataUrl)
      })
      void browserApi.syncLayout({ activeTabId: tab.tabId, bounds: null, occluded: true })
      return () => {
        cancelled = true
      }
    }

    setSnapshotUrl(null)
    syncBounds()

    const node = viewportRef.current
    const observer = node ? new ResizeObserver(() => syncBounds()) : null
    if (node && observer) observer.observe(node)
    window.addEventListener('resize', syncBounds)

    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', syncBounds)
    }
  }, [active, browserApi, effectiveOccluded, syncBounds, tab.tabId])

  async function handleTogglePickElement() {
    if (!browserApi) return
    if (pickingElement) {
      setPickingElement(false)
      await browserApi.stopElementPicker(tab.tabId)
      return
    }
    const owner = currentSidebarKey()
    setPickingElement(true)
    try {
      const picked = await browserApi.startElementPicker(tab.tabId)
      if (picked && owner === currentSidebarKey()) {
        insertPickedElementIntoComposer(picked)
      }
    } finally {
      setPickingElement(false)
    }
  }

  async function handleCaptureScreenshot() {
    if (!browserApi) return
    const owner = currentSidebarKey()
    const dataUrl = await browserApi.captureSnapshot(tab.tabId)
    if (dataUrl && owner === currentSidebarKey()) {
      insertScreenshotIntoComposer(dataUrl, currentUrl)
    }
  }

  function handleCloseFind() {
    setFind(CLOSED_FIND)
    void browserApi?.stopFindInPage(tab.tabId)
  }

  const dialogOpenChange = (dialog: BrowserDialog) => (open: boolean) =>
    setActiveDialog(open ? dialog : null)

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background">
      <BrowserToolbar
        url={currentUrl}
        isLoading={isLoading}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        pickingElement={pickingElement}
        onNavigate={(nextUrl) => void browserApi?.navigate(tab.tabId, nextUrl)}
        onBack={() => void browserApi?.goBack(tab.tabId)}
        onForward={() => void browserApi?.goForward(tab.tabId)}
        onReload={() => void browserApi?.reload(tab.tabId)}
        onStop={() => void browserApi?.stop(tab.tabId)}
        onTogglePickElement={() => void handleTogglePickElement()}
        overflowMenu={
          <BrowserOverflowMenu
            open={menuOpen}
            zoomFactor={zoomFactor}
            devicePreset={devicePreset}
            onOpenChange={setMenuOpen}
            onFindInPage={() => setFind((prev) => ({ ...prev, open: true }))}
            onPrint={() => void browserApi?.print(tab.tabId)}
            onChangeZoom={(next) => void browserApi?.setZoom(tab.tabId, next)}
            onSelectDevicePreset={(preset) => void browserApi?.setDevicePreset(tab.tabId, preset)}
            onCaptureScreenshot={() => void handleCaptureScreenshot()}
            onOpenImportCookies={() => setActiveDialog('cookies')}
            onOpenDownloads={() => setActiveDialog('downloads')}
            onOpenHistory={() => setActiveDialog('history')}
            onOpenClearData={() => setActiveDialog('clearData')}
            onOpenSettings={() => useUiShellStore.getState().openSettings('browser')}
          />
        }
      />
      {find.open && (
        <BrowserFindBar
          query={find.query}
          activeMatch={find.active}
          totalMatches={find.total}
          onChangeQuery={(next) => {
            setFind((prev) => ({ ...prev, query: next }))
            void browserApi?.findInPage(tab.tabId, next, { forward: true, findNext: false })
          }}
          onFindNext={(forward) => {
            void browserApi?.findInPage(tab.tabId, find.query, { forward, findNext: true })
          }}
          onClose={handleCloseFind}
        />
      )}
      {/* The native browser view cannot inherit the renderer panel's clipping. */}
      <div
        ref={viewportRef}
        className="relative mb-[var(--workspace-panel-radius)] min-h-0 flex-1 overflow-hidden bg-background"
      >
        {effectiveOccluded && snapshotUrl && (
          <img
            src={snapshotUrl}
            alt=""
            className="h-full w-full object-cover object-top select-none"
          />
        )}
        {!browserApi && (
          <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
            {t('browser.desktopOnly', 'Embedded browser is available in the Cowoo desktop app.')}
          </div>
        )}
      </div>

      <BrowserDownloadsDialog
        open={activeDialog === 'downloads'}
        onOpenChange={dialogOpenChange('downloads')}
      />
      <ChromeCookieImportDialog
        open={activeDialog === 'cookies'}
        onOpenChange={dialogOpenChange('cookies')}
      />
      <BrowserHistoryDialog
        open={activeDialog === 'history'}
        onOpenChange={dialogOpenChange('history')}
      />
      <BrowserClearDataDialog
        open={activeDialog === 'clearData'}
        onOpenChange={dialogOpenChange('clearData')}
      />
    </div>
  )
}
