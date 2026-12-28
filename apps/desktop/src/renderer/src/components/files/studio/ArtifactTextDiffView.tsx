import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactCompareHeader } from './compare/ArtifactCompareHeader'
import { TextDiffBody, type TextDiffDisplayMode } from './compare/TextDiffBody'
import { useRevisionRestore, useRevisionText } from './compare/use-revision-content'

export function ArtifactTextDiffView({
  threadId,
  artifactId,
  revision,
  currentText,
  archived,
  onClose,
  onRestored
}: {
  threadId: string
  artifactId: string
  revision: ArtifactRevisionSummary
  currentText: string
  archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<TextDiffDisplayMode>('inline')
  const { text: beforeText, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-text-diff-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        activeMode={mode}
        modes={[
          { id: 'inline', label: t('studio.compareModeInline') },
          { id: 'split', label: t('studio.compareModeSideBySide') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeText === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : (
        <TextDiffBody beforeText={beforeText} currentText={currentText} mode={mode} />
      )}
    </div>
  )
}
