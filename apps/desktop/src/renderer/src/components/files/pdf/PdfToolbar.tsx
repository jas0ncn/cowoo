import { ChevronDown, ChevronUp, PanelLeft, RotateCw, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { PdfZoomMode } from '../file-tab-view-state'
import { PdfZoomMenu } from './PdfZoomMenu'

export function PdfToolbar({
  disabled,
  page,
  numPages,
  zoomMode,
  scale,
  compactZoom,
  sidebarOpen,
  findOpen,
  onToggleSidebar,
  onJumpToPage,
  onZoomIn,
  onZoomOut,
  onSelectZoomMode,
  onSelectScale,
  onToggleFind,
  onRotateCw
}: {
  readonly disabled: boolean
  readonly page: number
  readonly numPages: number
  readonly zoomMode: PdfZoomMode
  readonly scale: number
  readonly compactZoom: boolean
  readonly sidebarOpen: boolean
  readonly findOpen: boolean
  onToggleSidebar(): void
  onJumpToPage(page: number): void
  onZoomIn(): void
  onZoomOut(): void
  onSelectZoomMode(mode: 'fit-width' | 'fit-page'): void
  onSelectScale(scale: number): void
  onToggleFind(): void
  onRotateCw(): void
}) {
  const { t } = useTranslation()
  const [pageInput, setPageInput] = useState(String(page))

  useEffect(() => {
    setPageInput(String(page))
  }, [page])

  const commitPageInput = () => {
    const parsed = Number.parseInt(pageInput.trim(), 10)
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= numPages) {
      onJumpToPage(parsed)
    } else {
      setPageInput(String(page))
    }
  }

  const sidebarLabel = t('pdfPreview.toggleSidebar', 'Toggle outline & thumbnails')
  const findLabel = t('pdfPreview.find', 'Search in PDF')
  const rotateLabel = t('pdfPreview.rotateCw', 'Rotate clockwise 90°')

  return (
    <div className="flex h-[34px] shrink-0 items-center justify-between gap-1 border-b border-border/70 bg-muted/70 px-1.5 select-none">
      <div className="flex min-w-0 items-center gap-0.5">
        <Button
          type="button"
          variant={sidebarOpen ? 'secondary' : 'ghost'}
          size="icon-xs"
          disabled={disabled}
          aria-pressed={sidebarOpen}
          aria-label={sidebarLabel}
          title={sidebarLabel}
          onClick={onToggleSidebar}
        >
          <PanelLeft className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || page <= 1}
          aria-label={t('pdfPreview.prevPage', 'Previous page')}
          title={t('pdfPreview.prevPage', 'Previous page')}
          onClick={() => onJumpToPage(page - 1)}
        >
          <ChevronUp className="size-3.5" />
        </Button>
        <div className="flex items-center gap-1 px-0.5 text-xs tabular-nums text-muted-foreground">
          <input
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={disabled ? '' : pageInput}
            aria-label={t('pdfPreview.pageNumber', 'Current page')}
            className="h-6 w-10 rounded border border-border/80 bg-background px-1 text-center text-xs text-foreground tabular-nums outline-none focus:border-ring disabled:opacity-50"
            onChange={(event) => setPageInput(event.target.value)}
            onBlur={commitPageInput}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitPageInput()
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                setPageInput(String(page))
                event.currentTarget.blur()
              }
            }}
          />
          <span className="shrink-0">/ {disabled ? '—' : numPages}</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || page >= numPages}
          aria-label={t('pdfPreview.nextPage', 'Next page')}
          title={t('pdfPreview.nextPage', 'Next page')}
          onClick={() => onJumpToPage(page + 1)}
        >
          <ChevronDown className="size-3.5" />
        </Button>
      </div>

      <PdfZoomMenu
        disabled={disabled}
        zoomMode={zoomMode}
        scale={scale}
        compact={compactZoom}
        onZoomIn={onZoomIn}
        onZoomOut={onZoomOut}
        onSelectZoomMode={onSelectZoomMode}
        onSelectScale={onSelectScale}
      />

      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant={findOpen ? 'secondary' : 'ghost'}
          size="icon-xs"
          disabled={disabled}
          aria-pressed={findOpen}
          aria-label={findLabel}
          title={findLabel}
          onClick={onToggleFind}
        >
          <Search className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled}
          aria-label={rotateLabel}
          title={rotateLabel}
          onClick={onRotateCw}
        >
          <RotateCw className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
