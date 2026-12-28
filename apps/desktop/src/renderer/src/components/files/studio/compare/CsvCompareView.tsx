import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { lazy, Suspense, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { parseCsv } from '../../artifacts/csv-parser'
import type { FileTabViewState } from '../../file-tab-view-state'
import { computeCsvCellDiff } from '../csv-cell-diff'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { TextDiffBody } from './TextDiffBody'
import { useRevisionRestore, useRevisionText } from './use-revision-content'

const FileCsvPreview = lazy(() => import('../../artifacts/FileCsvPreview'))

type CsvCompareMode = 'table' | 'source'

export function CsvCompareView({
  tab,
  threadId,
  artifactId,
  revision,
  kind,
  currentContent,
  logicalPath,
  name,
  archived,
  searchInputRef,
  viewStateRef,
  onContentChange,
  onSwitchToSource,
  onClose,
  onRestored
}: {
  readonly tab: WorkspaceFileTab
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly kind: 'csv' | 'tsv'
  readonly currentContent: string
  readonly logicalPath: string
  readonly name: string
  readonly archived: boolean
  readonly searchInputRef: RefObject<HTMLInputElement | null>
  readonly viewStateRef: RefObject<FileTabViewState | null>
  onContentChange?(nextContent: string): void
  onSwitchToSource(line?: number): void
  onClose(): void
  onRestored?(): void
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<CsvCompareMode>('table')
  const { text: beforeText, error } = useRevisionText(threadId, artifactId, revision.id)
  const { restoring, restore } = useRevisionRestore(
    threadId,
    artifactId,
    revision.id,
    onClose,
    onRestored
  )

  const summary = useMemo(() => {
    if (beforeText === null) return undefined
    const delimiter = kind === 'tsv' ? '\t' : ','
    const beforeParsed = parseCsv(beforeText, delimiter)
    const afterParsed = parseCsv(currentContent, delimiter)
    if (!beforeParsed.ok || !afterParsed.ok) return undefined
    const diff = computeCsvCellDiff(beforeParsed.rows, afterParsed.rows)
    return t('studio.compareCsvSummary', {
      modified: diff.modifiedCells.size,
      added: diff.addedRows.size,
      removed: diff.removedRowCount
    })
  }, [beforeText, currentContent, kind, t])

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-csv-compare-view>
      <ArtifactCompareHeader
        revision={revision}
        archived={archived}
        restoring={restoring}
        summary={summary}
        activeMode={mode}
        modes={[
          { id: 'table', label: t('studio.compareModeTableDiff') },
          { id: 'source', label: t('studio.compareModeSourceDiff') }
        ]}
        onModeChange={setMode}
        onRestore={() => void restore()}
        onClose={onClose}
      />

      {error ? (
        <p className="p-4 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
      ) : beforeText === null ? (
        <p className="p-4 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : mode === 'source' ? (
        <TextDiffBody beforeText={beforeText} currentText={currentContent} mode="inline" />
      ) : (
        <div className="min-h-0 flex-1 overflow-hidden">
          <Suspense
            fallback={<p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>}
          >
            <FileCsvPreview
              kind={kind}
              content={currentContent}
              name={name}
              tab={tab}
              logicalPath={logicalPath}
              artifactId={artifactId}
              comparingRev={revision}
              searchInputRef={searchInputRef}
              viewStateRef={viewStateRef}
              onContentChange={onContentChange}
              onSwitchToSource={onSwitchToSource}
            />
          </Suspense>
        </div>
      )}
    </div>
  )
}
