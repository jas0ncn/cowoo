import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { prepareHtmlPreviewDocument } from '../../html-preview-document'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { TextDiffBody } from './TextDiffBody'
import { useRevisionRestore, useRevisionText } from './use-revision-content'

type HtmlCompareMode = 'visual' | 'source'

export function HtmlCompareView({
  threadId,
  artifactId,
  revision,
  currentHtml,
  displayPath,
  archived,
  onClose,
  onRestored
}: {
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly currentHtml: string
  readonly displayPath: string
  readonly archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<HtmlCompareMode>('visual')
  const { text: beforeHtml, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  const [beforeToken] = useState(() => crypto.randomUUID())
  const [afterToken] = useState(() => crypto.randomUUID())
  const beforeSrcDoc = useMemo(
    () => (beforeHtml === null ? '' : prepareHtmlPreviewDocument(beforeHtml, beforeToken)),
    [beforeHtml, beforeToken]
  )
  const afterSrcDoc = useMemo(
    () => prepareHtmlPreviewDocument(currentHtml, afterToken),
    [currentHtml, afterToken]
  )

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-html-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        activeMode={mode}
        modes={[
          { id: 'visual', label: t('studio.compareModeVisualSideBySide') },
          { id: 'source', label: t('studio.compareModeSourceDiff') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeHtml === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : mode === 'source' ? (
        <TextDiffBody beforeText={beforeHtml} currentText={currentHtml} mode="inline" />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden bg-muted/20 p-3 md:grid-cols-2">
          {[
            {
              label: `v${revision.revNum}`,
              srcDoc: beforeSrcDoc,
              title: `${displayPath} v${revision.revNum}`
            },
            { label: t('studio.currentVersion'), srcDoc: afterSrcDoc, title: displayPath }
          ].map((pane) => (
            <div
              key={pane.label}
              className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs"
            >
              <div className="flex h-7 shrink-0 items-center border-b border-border bg-muted/30 px-2.5 text-[11px] font-medium text-muted-foreground">
                {pane.label}
              </div>
              <iframe
                title={pane.title}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                srcDoc={pane.srcDoc}
                className="min-h-0 w-full flex-1 border-0 bg-white"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
