import type { ThreadArtifactsResponse } from '@cowoo/shared'
import { Layers3, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function ArtifactsEmptyState({
  data,
  filtered,
  hiddenByCoreCount = 0,
  error,
  onShowAllChanges
}: {
  data?: ThreadArtifactsResponse
  filtered: boolean
  hiddenByCoreCount?: number
  error?: boolean
  onShowAllChanges?: () => void
}) {
  const { t } = useTranslation()
  if (!data && error) return null
  if (!data) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
        <span>{t('artifacts.scanning')}</span>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center justify-center gap-2.5 px-4 py-10 text-center text-xs text-muted-foreground">
      <Layers3 className="size-6 opacity-35" />
      <p className="max-w-56 leading-relaxed">
        {hiddenByCoreCount > 0
          ? t('artifacts.emptyCoreOnly', { count: hiddenByCoreCount })
          : t(filtered ? 'artifacts.noMatches' : 'artifacts.empty')}
      </p>
      {hiddenByCoreCount > 0 && onShowAllChanges && (
        <Button variant="outline" size="xs" onClick={onShowAllChanges}>
          {t('artifacts.viewAllChanged', { count: hiddenByCoreCount })}
        </Button>
      )}
    </div>
  )
}
