import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { PdfRotation, PdfSidebarMode } from '../file-tab-view-state'
import { PdfOutlineTree } from './PdfOutlineTree'
import { PdfThumbnailList } from './PdfThumbnailList'
import type { PdfOutlineNode } from './use-pdf-document'

export function PdfSidebar({
  doc,
  numPages,
  currentPage,
  rotation,
  mode,
  outline,
  overlay,
  onChangeMode,
  onSelectPage
}: {
  readonly doc: PDFDocumentProxy
  readonly numPages: number
  readonly currentPage: number
  readonly rotation: PdfRotation
  readonly mode: Exclude<PdfSidebarMode, 'none'>
  readonly outline: readonly PdfOutlineNode[]
  readonly overlay: boolean
  onChangeMode(mode: PdfSidebarMode): void
  onSelectPage(page: number): void
}) {
  const { t } = useTranslation()

  const handleSelect = (page: number) => {
    onSelectPage(page)
    if (overlay) onChangeMode('none')
  }

  return (
    <aside
      data-slot="pdf-sidebar"
      data-overlay={overlay ? 'true' : 'false'}
      className={cn(
        'flex w-[188px] shrink-0 flex-col border-r border-border bg-sidebar select-none',
        overlay && 'absolute inset-y-0 left-0 z-20 shadow-floating'
      )}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-border/70 p-1.5">
        {(
          [
            { key: 'outline', label: t('pdfPreview.outline', 'Outline') },
            { key: 'thumbnails', label: t('pdfPreview.thumbnails', 'Thumbnails') }
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={mode === tab.key}
            onClick={() => onChangeMode(tab.key)}
            className={cn(
              'min-w-0 flex-1 truncate rounded-md px-2 py-1 text-xs font-medium transition',
              mode === tab.key
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {mode === 'outline' ? (
        <PdfOutlineTree
          doc={doc}
          outline={outline}
          onSelectPage={handleSelect}
          onSwitchToThumbnails={() => onChangeMode('thumbnails')}
        />
      ) : (
        <PdfThumbnailList
          doc={doc}
          numPages={numPages}
          currentPage={currentPage}
          rotation={rotation}
          onSelectPage={handleSelect}
        />
      )}
    </aside>
  )
}
