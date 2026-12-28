import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileMarkdown } from '../../FileMarkdown'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { TextDiffBody } from './TextDiffBody'
import { useRevisionRestore, useRevisionText } from './use-revision-content'

type MarkdownCompareMode = 'rendered' | 'source'

export function MarkdownCompareView({
  projectId,
  threadId,
  artifactId,
  revision,
  currentMarkdown,
  logicalPath,
  archived,
  onClose,
  onRestored
}: {
  readonly projectId: string
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly currentMarkdown: string
  readonly logicalPath: string
  readonly archived: boolean
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<MarkdownCompareMode>('rendered')
  const { text: beforeMarkdown, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  const leftScrollRef = useRef<HTMLDivElement>(null)
  const rightScrollRef = useRef<HTMLDivElement>(null)
  const syncingRef = useRef<'left' | 'right' | null>(null)

  function syncScroll(from: 'left' | 'right') {
    if (syncingRef.current && syncingRef.current !== from) return
    const source = from === 'left' ? leftScrollRef.current : rightScrollRef.current
    const target = from === 'left' ? rightScrollRef.current : leftScrollRef.current
    if (!source || !target) return
    const maxSource = source.scrollHeight - source.clientHeight
    const maxTarget = target.scrollHeight - target.clientHeight
    if (maxSource <= 0 || maxTarget <= 0) return
    syncingRef.current = from
    target.scrollTop = (source.scrollTop / maxSource) * maxTarget
    window.requestAnimationFrame(() => {
      if (syncingRef.current === from) syncingRef.current = null
    })
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-markdown-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        activeMode={mode}
        modes={[
          { id: 'rendered', label: t('studio.compareModeRenderedSideBySide') },
          { id: 'source', label: t('studio.compareModeSourceDiff') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeMarkdown === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : mode === 'source' ? (
        <TextDiffBody beforeText={beforeMarkdown} currentText={currentMarkdown} mode="inline" />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden bg-muted/20 p-3 md:grid-cols-2">
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs">
            <div className="flex h-7 shrink-0 items-center border-b border-border bg-muted/30 px-2.5 text-[11px] font-medium text-muted-foreground">
              v{revision.revNum}
            </div>
            <div
              ref={leftScrollRef}
              onScroll={() => syncScroll('left')}
              className="min-h-0 flex-1 overflow-auto"
            >
              <FileMarkdown
                text={beforeMarkdown}
                path={logicalPath}
                projectId={projectId}
                threadId={threadId}
              />
            </div>
          </div>
          <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs">
            <div className="flex h-7 shrink-0 items-center border-b border-border bg-muted/30 px-2.5 text-[11px] font-medium text-muted-foreground">
              {t('studio.currentVersion')}
            </div>
            <div
              ref={rightScrollRef}
              onScroll={() => syncScroll('right')}
              className="min-h-0 flex-1 overflow-auto"
            >
              <FileMarkdown
                text={currentMarkdown}
                path={logicalPath}
                projectId={projectId}
                threadId={threadId}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
