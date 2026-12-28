import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { svgBlob } from '../../artifacts/artifact-svg-export'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { ImageCompareSurface } from './ImageCompareSurface'
import { TextDiffBody } from './TextDiffBody'
import { useRevisionRestore, useRevisionText } from './use-revision-content'

type SvgCompareMode = 'slider' | 'side-by-side' | 'source'

function useSvgBlobUrl(source: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (source === null) {
      setUrl(null)
      return
    }
    const nextUrl = URL.createObjectURL(svgBlob(source))
    setUrl(nextUrl)
    return () => URL.revokeObjectURL(nextUrl)
  }, [source])
  return url
}

export function SvgCompareView({
  threadId,
  artifactId,
  revision,
  currentSvg,
  name,
  archived,
  onClose,
  onRestored
}: {
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly currentSvg: string
  readonly name: string
  readonly archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<SvgCompareMode>('slider')
  const { text: beforeSvg, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )
  const beforeUrl = useSvgBlobUrl(beforeSvg)
  const afterUrl = useSvgBlobUrl(currentSvg)

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-svg-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        activeMode={mode}
        modes={[
          { id: 'slider', label: t('studio.compareModeSlider') },
          { id: 'side-by-side', label: t('studio.compareModeSideBySide') },
          { id: 'source', label: t('studio.compareModeSourceDiff') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeSvg === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : mode === 'source' ? (
        <TextDiffBody beforeText={beforeSvg} currentText={currentSvg} mode="inline" />
      ) : !beforeUrl || !afterUrl ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : (
        <ImageCompareSurface
          mode={mode}
          beforeUrl={beforeUrl}
          afterUrl={afterUrl}
          revNum={revision.revNum}
          alt={name}
          checker
        />
      )}
    </div>
  )
}
