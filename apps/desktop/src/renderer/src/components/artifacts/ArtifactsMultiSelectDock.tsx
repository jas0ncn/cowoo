import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function ArtifactsMultiSelectDock({
  selected,
  onClear,
  onReference
}: {
  selected: number
  onClear(): void
  onReference(ask: boolean): void
}) {
  const { t } = useTranslation()
  if (selected <= 0) return null

  return (
    <div
      data-artifacts-multiselect-dock
      className="flex min-h-9 shrink-0 flex-wrap items-center gap-1.5 border-t border-border bg-muted/40 px-2.5 py-1.5 text-xs"
    >
      <span className="mr-auto font-medium text-foreground">
        {t('artifacts.selected', { count: selected })}
      </span>
      <Button size="xs" variant="ghost" onClick={onClear}>
        {t('artifacts.cancel')}
      </Button>
      <Button size="xs" variant="outline" onClick={() => onReference(false)}>
        {t('artifacts.addToChat')}
      </Button>
      <Button size="xs" onClick={() => onReference(true)}>
        {t('artifacts.ask')}
      </Button>
    </div>
  )
}
