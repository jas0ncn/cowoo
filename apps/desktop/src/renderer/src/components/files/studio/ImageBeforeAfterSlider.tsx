import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactCompareHeader } from './compare/ArtifactCompareHeader'
import { ImageCompareSurface, type VisualCompareMode } from './compare/ImageCompareSurface'
import { useRevisionBlobUrl, useRevisionRestore } from './compare/use-revision-content'

export function ImageBeforeAfterSlider({
  threadId,
  artifactId,
  revision,
  afterUrl,
  alt,
  archived,
  onClose,
  onRestored
}: {
  threadId: string
  artifactId: string
  revision: ArtifactRevisionSummary
  afterUrl: string
  alt: string
  archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<VisualCompareMode>('slider')
  const { url: beforeUrl, error } = useRevisionBlobUrl(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-image-before-after>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        activeMode={mode}
        modes={[
          { id: 'slider', label: t('studio.compareModeSlider') },
          { id: 'side-by-side', label: t('studio.compareModeSideBySide') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : !beforeUrl ? (
        <div className="grid min-h-0 flex-1 place-items-center bg-muted/20">
          <p className="text-xs text-muted-foreground">{t('files.loading')}</p>
        </div>
      ) : (
        <ImageCompareSurface
          mode={mode}
          beforeUrl={beforeUrl}
          afterUrl={afterUrl}
          revNum={revision.revNum}
          alt={alt}
        />
      )}
    </div>
  )
}
