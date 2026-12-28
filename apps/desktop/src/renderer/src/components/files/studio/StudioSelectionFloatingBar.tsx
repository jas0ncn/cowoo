import { X } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'

export function StudioSelectionFloatingBar({
  onAsk,
  onAddToComposer,
  onClear,
  className,
  enableHotkeys = true
}: {
  onAsk(): void
  onAddToComposer(): void
  onClear(): void
  className?: string
  enableHotkeys?: boolean
}) {
  const { t } = useTranslation()

  useEffect(() => {
    if (!enableHotkeys) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return
      const target = event.target
      const inEditableInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement &&
          target.isContentEditable &&
          !target.closest('.cm-content'))
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClear()
        return
      }
      if (inEditableInput) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        onAsk()
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'l') {
        event.preventDefault()
        event.stopPropagation()
        onAddToComposer()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [enableHotkeys, onAddToComposer, onAsk, onClear])

  return (
    <div
      data-studio-selection-bar
      onMouseDown={(event) => event.preventDefault()}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        'pointer-events-auto inline-flex items-center gap-0.5 rounded-lg border border-border bg-popover p-0.5 text-xs text-popover-foreground shadow-floating',
        className
      )}
    >
      <button
        type="button"
        data-studio-bar-ask
        className="rounded-md bg-brand px-2.5 py-1 text-xs font-medium whitespace-nowrap text-primary-foreground transition-opacity hover:opacity-90"
        onClick={onAsk}
      >
        {t('studio.ask')}
      </button>
      <button
        type="button"
        data-studio-bar-composer
        className="rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent"
        onClick={onAddToComposer}
      >
        {t('studio.addToComposer')}
      </button>
      <button
        type="button"
        data-studio-bar-close
        aria-label={t('common.close', 'Close')}
        title={t('common.close', 'Close')}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        onClick={onClear}
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}
