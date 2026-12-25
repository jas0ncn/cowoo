import { RotateCcw } from 'lucide-react'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { FileFindBar } from '../FileFindBar'
import { FileUnavailable } from '../WorkspaceImage'
import { PdfLoadingSkeleton } from './PdfLoadingSkeleton'
import { PdfPageList } from './PdfPageList'
import { PdfPasswordPrompt } from './PdfPasswordPrompt'
import { PdfSidebar } from './PdfSidebar'
import { PdfToolbar } from './PdfToolbar'
import { isPdfDocDestroyed } from './pdfjs-runtime'
import { usePdfDocument, type PdfSource } from './use-pdf-document'
import { usePdfFind } from './use-pdf-find'
import { usePdfShortcuts } from './use-pdf-shortcuts'
import { usePdfViewState } from './use-pdf-view-state'
import './pdf-viewer.css'

export default function FilePdfPreview({
  tabId,
  fileName,
  source,
  reloadToken = 0,
  errorActions,
  onStatusChange
}: {
  readonly tabId: string
  readonly fileName: string
  readonly source: PdfSource
  readonly reloadToken?: number
  readonly errorActions?: ReactNode
  readonly onStatusChange?: (status: 'ready' | 'missing' | 'other') => void
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const containerRef = useRef<HTMLDivElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const onReloadedRef = useRef<(numPages: number) => void>(() => undefined)

  const pdf = usePdfDocument({
    tabId,
    source,
    daemon,
    reloadToken,
    onReloaded: useCallback((n: number) => onReloadedRef.current(n), [])
  })

  const view = usePdfViewState({
    tabId,
    fileName,
    containerRef,
    status: pdf.status,
    numPages: pdf.numPages,
    pageSizes: pdf.pageSizes,
    hasOutline: pdf.outline.length > 0
  })
  onReloadedRef.current = view.handleReloaded

  useEffect(() => {
    onStatusChange?.(
      pdf.status === 'ready' ? 'ready' : pdf.status === 'missing' ? 'missing' : 'other'
    )
  }, [pdf.status, onStatusChange])

  const find = usePdfFind({
    doc: pdf.doc,
    docVersion: pdf.docVersion,
    onJumpToPage: useCallback((p: number) => view.jumpToPage(p, 'smooth'), [view.jumpToPage])
  })

  usePdfShortcuts({
    containerRef,
    viewportRef,
    findOpen: find.open,
    onOpenFind: find.openFind,
    onCloseFind: find.closeFind,
    onZoomIn: view.zoomIn,
    onZoomOut: view.zoomOut,
    onZoomReset: () => view.selectZoomMode('fit-width'),
    onPinchZoom: view.pinchZoom
  })

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PdfToolbar
        disabled={pdf.status !== 'ready'}
        page={view.page}
        numPages={pdf.numPages}
        zoomMode={view.zoomMode}
        scale={view.scale}
        compactZoom={view.compactZoom}
        sidebarOpen={view.sidebarMode !== 'none'}
        findOpen={find.open}
        onToggleSidebar={view.toggleSidebar}
        onJumpToPage={(p) => view.jumpToPage(p, 'smooth')}
        onZoomIn={view.zoomIn}
        onZoomOut={view.zoomOut}
        onSelectZoomMode={view.selectZoomMode}
        onSelectScale={view.selectScale}
        onToggleFind={find.toggleFind}
        onRotateCw={view.rotateCw}
      />
      {find.open && pdf.status === 'ready' && (
        <FileFindBar
          query={find.query}
          active={find.active}
          total={find.matches.length}
          truncated={find.truncated}
          caseSensitive={find.caseSensitive}
          wholeWord={false}
          regex={false}
          showWholeWord={false}
          showRegex={false}
          notice={find.scannedNotice}
          onChangeQuery={find.changeQuery}
          onToggleCase={find.toggleCase}
          onToggleWholeWord={() => undefined}
          onToggleRegex={() => undefined}
          onStep={find.step}
          onClose={find.closeFind}
        />
      )}
      {pdf.status === 'loading' || (pdf.status === 'ready' && isPdfDocDestroyed(pdf.doc)) ? (
        <PdfLoadingSkeleton />
      ) : pdf.status === 'password' ? (
        <PdfPasswordPrompt
          fileName={fileName}
          error={pdf.passwordError}
          onSubmit={pdf.submitPassword}
        />
      ) : pdf.status === 'missing' ? (
        <FileUnavailable name={fileName} missing />
      ) : pdf.status === 'oversized' ? (
        <FileUnavailable
          name={fileName}
          hint={t(
            'pdfPreview.oversizedFallback',
            'This PDF exceeds the 50 MB inline preview limit. Open it in your default app instead.'
          )}
        >
          {errorActions}
        </FileUnavailable>
      ) : pdf.status === 'corrupt' || !pdf.doc ? (
        <FileUnavailable
          name={fileName}
          hint={t(
            'pdfPreview.corruptHint',
            'Unable to parse this PDF file. It may be corrupted or unsupported.'
          )}
        >
          <Button type="button" variant="outline" size="sm" onClick={pdf.retry}>
            <RotateCcw className="size-3.5" />
            {t('pdfPreview.retry', 'Retry')}
          </Button>
          {errorActions}
        </FileUnavailable>
      ) : (
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {view.sidebarMode !== 'none' && (
            <PdfSidebar
              doc={pdf.doc}
              numPages={pdf.numPages}
              currentPage={view.page}
              rotation={view.rotation}
              mode={view.sidebarMode}
              outline={pdf.outline}
              overlay={view.narrowOverlay}
              onChangeMode={view.changeSidebarMode}
              onSelectPage={(p) => view.jumpToPage(p, 'smooth')}
            />
          )}
          <PdfPageList
            viewportRef={viewportRef}
            doc={pdf.doc}
            metrics={view.layout.metrics}
            scale={view.scale}
            rotation={view.rotation}
            currentPage={view.page}
            scrollTarget={view.scrollTarget}
            findQuery={find.open ? find.query : ''}
            findCaseSensitive={find.caseSensitive}
            matches={find.open ? find.matches : []}
            activeMatchIndex={find.activeMatchIndex}
            onScrollPosition={view.updateScrollPosition}
            onNavigatePage={(p) => view.jumpToPage(p, 'smooth')}
          />
        </div>
      )}
    </div>
  )
}
