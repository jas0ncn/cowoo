import type { ThreadArtifactsResponse } from '@cowoo/shared'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useUiShellStore } from '@/state/ui-shell-store'

export function ArtifactsEmptyState({
  data,
  filtered,
  error
}: {
  data?: ThreadArtifactsResponse
  filtered: boolean
  error?: boolean
}) {
  const { t } = useTranslation()
  if (!data && error) return null
  if (!data) {
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />{' '}
        {t('artifacts.scanning')}
      </div>
    )
  }
  return (
    <div className="space-y-2 p-2 text-xs text-muted-foreground">
      <p>{t(filtered ? 'artifacts.noMatches' : 'artifacts.empty')}</p>
      {!filtered && data.baselineFileCount > 0 && (
        <>
          <p>{t('artifacts.baselineFiles', { count: data.baselineFileCount })}</p>
          <Button
            variant="outline"
            size="xs"
            onClick={() => useUiShellStore.getState().setSidebarDrawer('files')}
          >
            {t('artifacts.openFiles')}
          </Button>
        </>
      )}
    </div>
  )
}
