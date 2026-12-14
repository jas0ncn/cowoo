import { Check, Download, Maximize, Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import type { ArtifactSurface } from '../file-tab-view-state'
import { ArtifactIconButton } from './ArtifactIconButton'

export function ArtifactViewportToolbar({
  zoom,
  surface,
  metaText,
  onZoom,
  onFit,
  onActual,
  onToggleSize,
  onSurfaceChange,
  onExport,
  exporting
}: {
  zoom: number
  surface: ArtifactSurface
  metaText: string
  onZoom(factor: number): void
  onFit(): void
  onActual(): void
  onToggleSize(): void
  onSurfaceChange(surface: ArtifactSurface): void
  onExport(format: 'svg' | 'png'): void
  exporting: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const labels = {
    checker: t('artifactPreview.checker', 'Checkerboard'),
    light: t('artifactPreview.light', 'Light canvas'),
    dark: t('artifactPreview.dark', 'Dark canvas')
  }
  const exportLabel = t('artifactPreview.export', 'Export')
  return (
    <div className="flex h-[34px] shrink-0 items-center gap-0.5 border-b border-border bg-muted/35 px-1.5">
      <ArtifactIconButton
        label={t('artifactPreview.zoomOut', 'Zoom out')}
        onClick={() => onZoom(0.8)}
        disabled={zoom <= 0.1}
      >
        <Minus />
      </ArtifactIconButton>
      <ArtifactIconButton
        label={t('artifactPreview.toggleSize', 'Toggle fit and actual size')}
        size="xs"
        className="min-w-12 px-1 tabular-nums"
        onClick={onToggleSize}
      >
        {Math.round(zoom * 100)}%
      </ArtifactIconButton>
      <ArtifactIconButton
        label={t('artifactPreview.zoomIn', 'Zoom in')}
        onClick={() => onZoom(1.25)}
        disabled={zoom >= 8}
      >
        <Plus />
      </ArtifactIconButton>
      <ArtifactIconButton label={t('artifactPreview.fit', 'Fit to window')} onClick={onFit}>
        <Maximize />
      </ArtifactIconButton>
      <ArtifactIconButton
        label={t('artifactPreview.actual', 'Actual size')}
        size="xs"
        onClick={onActual}
      >
        1:1
      </ArtifactIconButton>
      <span className="ml-1 hidden min-w-0 flex-1 truncate text-[11px] text-muted-foreground tabular-nums @min-[420px]:block">
        {metaText}
      </span>
      <div className="ml-auto flex shrink-0 items-center rounded-md border border-border">
        {(['checker', 'light', 'dark'] as const).map((choice) => (
          <ArtifactIconButton
            key={choice}
            label={labels[choice]}
            aria-pressed={surface === choice}
            onClick={() => onSurfaceChange(choice)}
            className="size-6 rounded-sm"
          >
            <span
              className={cn(
                'grid size-4 place-items-center rounded-sm border border-border',
                `artifact-surface-${choice}`
              )}
            >
              {surface === choice && <Check className="size-3" />}
            </span>
          </ArtifactIconButton>
        ))}
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            className="shrink-0"
            title={exportLabel}
            aria-label={exportLabel}
            disabled={exporting}
          >
            <Download />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-max min-w-40 max-w-[260px] space-y-0.5 p-1">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              setOpen(false)
              onExport('svg')
            }}
          >
            {t('artifactPreview.exportSvg', 'Export SVG')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              setOpen(false)
              onExport('png')
            }}
          >
            {t('artifactPreview.exportPng', 'Export PNG (2×)')}
          </Button>
        </PopoverContent>
      </Popover>
    </div>
  )
}
