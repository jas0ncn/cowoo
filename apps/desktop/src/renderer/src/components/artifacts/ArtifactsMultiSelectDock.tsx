import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function ArtifactsMultiSelectDock({
  count,
  selected,
  mode,
  onClear,
  onSelect,
  onReference
}: {
  count: number
  selected: number
  mode: boolean
  onClear(): void
  onSelect(): void
  onReference(ask: boolean): void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-1 border-t border-border px-2 py-1 text-[11px] text-muted-foreground">
      <span className="mr-auto">
        {t(mode ? 'artifacts.selected' : 'artifacts.items', { count: mode ? selected : count })}
      </span>
      {mode ? (
        <>
          <Button size="xs" variant="ghost" onClick={onClear}>
            {t('artifacts.cancel')}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!selected}
            onClick={() => onReference(false)}
          >
            {t('artifacts.addToChat')}
          </Button>
          <Button size="xs" disabled={!selected} onClick={() => onReference(true)}>
            {t('artifacts.ask')}
          </Button>
        </>
      ) : (
        count > 0 && (
          <Button size="xs" variant="ghost" onClick={onSelect}>
            {t('artifacts.selectShortcut', {
              modifier:
                window.cowooDesktop?.platform === 'darwin' || navigator.platform.startsWith('Mac')
                  ? '⌘'
                  : 'Ctrl'
            })}
          </Button>
        )
      )}
    </div>
  )
}
