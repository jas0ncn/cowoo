import { Check, ChevronDown, Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import type { PdfZoomMode } from '../file-tab-view-state'
import { PDF_MAX_SCALE, PDF_MIN_SCALE, PDF_ZOOM_PRESETS } from './pdf-layout'

export function PdfZoomMenu({
  disabled,
  zoomMode,
  scale,
  compact,
  onZoomIn,
  onZoomOut,
  onSelectZoomMode,
  onSelectScale
}: {
  readonly disabled: boolean
  readonly zoomMode: PdfZoomMode
  readonly scale: number
  readonly compact: boolean
  onZoomIn(): void
  onZoomOut(): void
  onSelectZoomMode(mode: 'fit-width' | 'fit-page'): void
  onSelectScale(scale: number): void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const percentLabel = `${Math.round(scale * 100)}%`
  const triggerLabel = compact
    ? percentLabel
    : zoomMode === 'fit-width'
      ? t('pdfPreview.fitWidth', 'Fit width')
      : zoomMode === 'fit-page'
        ? t('pdfPreview.fitPage', 'Fit page')
        : percentLabel

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={disabled || scale <= PDF_MIN_SCALE + 0.001}
        aria-label={t('files.zoomOut', 'Zoom out')}
        title={t('files.zoomOut', 'Zoom out')}
        onClick={onZoomOut}
      >
        <Minus className="size-3.5" />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled}
            className="h-6 gap-1 px-1.5 text-xs tabular-nums"
            aria-label={t('pdfPreview.zoomMenu', 'Zoom options')}
          >
            <span className="max-w-24 truncate">{triggerLabel}</span>
            <ChevronDown className="size-3 opacity-70" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="center"
          className="min-w-[168px] w-max max-w-[260px] space-y-0.5 p-1"
        >
          {(
            [
              {
                key: 'fit-width',
                label: t('pdfPreview.fitWidth', 'Fit width'),
                active: zoomMode === 'fit-width',
                onClick: () => onSelectZoomMode('fit-width')
              },
              {
                key: 'fit-page',
                label: t('pdfPreview.fitPage', 'Fit page'),
                active: zoomMode === 'fit-page',
                onClick: () => onSelectZoomMode('fit-page')
              },
              {
                key: 'actual',
                label: t('pdfPreview.actualSize', 'Actual size (100%)'),
                active: zoomMode === 'custom' && Math.abs(scale - 1) < 0.005,
                onClick: () => onSelectScale(1)
              }
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1 text-xs hover:bg-accent"
              onClick={() => {
                item.onClick()
                setOpen(false)
              }}
            >
              <span className="whitespace-nowrap">{item.label}</span>
              <Check
                className={cn('size-3.5 shrink-0', item.active ? 'opacity-100' : 'opacity-0')}
              />
            </button>
          ))}
          <div className="my-1 h-px bg-border" />
          {PDF_ZOOM_PRESETS.map((preset) => {
            const active = zoomMode === 'custom' && Math.abs(scale - preset) < 0.005
            return (
              <button
                key={preset}
                type="button"
                className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1 text-xs tabular-nums hover:bg-accent"
                onClick={() => {
                  onSelectScale(preset)
                  setOpen(false)
                }}
              >
                <span>{Math.round(preset * 100)}%</span>
                <Check className={cn('size-3.5 shrink-0', active ? 'opacity-100' : 'opacity-0')} />
              </button>
            )
          })}
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={disabled || scale >= PDF_MAX_SCALE - 0.001}
        aria-label={t('files.zoomIn', 'Zoom in')}
        title={t('files.zoomIn', 'Zoom in')}
        onClick={onZoomIn}
      >
        <Plus className="size-3.5" />
      </Button>
    </div>
  )
}
