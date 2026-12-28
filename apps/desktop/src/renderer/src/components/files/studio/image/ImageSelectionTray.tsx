import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { ImageRegionItem } from './use-image-studio'

export function ImageSelectionTray({
  regions,
  focusedId,
  onFocus,
  onRemove,
  onClear,
  onAddToComposer,
  onAsk
}: {
  regions: readonly ImageRegionItem[]
  focusedId: string | null
  onFocus(id: string): void
  onRemove(id: string): void
  onClear(): void
  onAddToComposer(): void
  onAsk(): void
}) {
  const { t } = useTranslation()
  if (regions.length === 0) return null

  return (
    <div
      data-image-selection-tray
      className="flex shrink-0 items-center gap-2 border-t border-border bg-background/95 px-3 py-1.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {regions.map((region) => (
          <div
            key={region.id}
            data-image-region-chip={region.index}
            className={cn(
              'inline-flex shrink-0 items-center gap-1 rounded-md border bg-muted/60 py-0.5 pr-1 pl-0.5 text-xs transition-colors',
              focusedId === region.id
                ? 'border-brand-text/60 bg-brand-soft text-brand-text'
                : 'border-border text-foreground hover:border-brand-text/40'
            )}
          >
            <button
              type="button"
              className="inline-flex items-center gap-1"
              onClick={() => onFocus(region.id)}
            >
              {region.thumbUrl && (
                <img
                  src={region.thumbUrl}
                  alt={`#${region.index}`}
                  className="size-6 rounded-sm object-cover ring-1 ring-border/70"
                />
              )}
              <span className="px-0.5 font-mono text-[11px] font-medium">#{region.index}</span>
            </button>
            <button
              type="button"
              aria-label={t('common.remove', 'Remove')}
              className="grid size-4 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => onRemove(region.id)}
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
      </div>

      <div className="flex shrink-0 items-center gap-1 text-xs">
        <button
          type="button"
          data-image-tray-clear
          className="rounded-md px-2 py-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onClear}
        >
          {t('studio.clear')}
        </button>
        <button
          type="button"
          data-image-tray-composer
          className="rounded-md px-2.5 py-1 font-medium text-foreground transition-colors hover:bg-accent"
          onClick={onAddToComposer}
        >
          {t('studio.addToComposer')}
        </button>
        <button
          type="button"
          data-image-tray-ask
          className="rounded-md bg-brand px-2.5 py-1 font-medium text-primary-foreground transition-opacity hover:opacity-90"
          onClick={onAsk}
        >
          {t('studio.ask')}
        </button>
      </div>
    </div>
  )
}
