import { PanelTop, RotateCcw } from 'lucide-react'
import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactIconButton } from './ArtifactIconButton'
import { ArtifactSearchInput } from './ArtifactSearchInput'
import { ArtifactNoticeBar } from './ArtifactStatusCard'
import { MAX_CSV_COLUMNS } from './csv-parser'

export function CsvPreviewToolbar({
  searchInputRef,
  query,
  term,
  hasHeader,
  hasSort,
  stats,
  raggedRowCount,
  onQuery,
  onToggleHeader,
  onResetSort,
  onSwitchToSource
}: {
  searchInputRef: RefObject<HTMLInputElement | null>
  query: string
  term: string
  hasHeader: boolean
  hasSort: boolean
  stats: { rows: number; cols: number; visible: number }
  raggedRowCount: number
  onQuery(value: string): void
  onToggleHeader(): void
  onResetSort(): void
  onSwitchToSource(): void
}) {
  const { t } = useTranslation()
  const [truncatedDismissed, setTruncatedDismissed] = useState(false)
  const [raggedDismissed, setRaggedDismissed] = useState(false)

  return (
    <>
      <div className="flex h-[34px] shrink-0 items-center gap-1 bg-muted/70 px-1.5">
        <ArtifactSearchInput
          inputRef={searchInputRef}
          label={t('artifactPreview.searchTable', 'Filter rows')}
          value={query}
          onChange={onQuery}
        />
        <ArtifactIconButton
          label={t('artifactPreview.headerRow', 'Header row')}
          aria-pressed={hasHeader}
          className={hasHeader ? 'bg-accent text-accent-foreground' : undefined}
          onClick={onToggleHeader}
        >
          <PanelTop />
        </ArtifactIconButton>
        {hasSort && (
          <ArtifactIconButton
            label={t('artifactPreview.resetSort', 'Reset sort')}
            onClick={onResetSort}
          >
            <RotateCcw />
          </ArtifactIconButton>
        )}
        <span
          aria-live="polite"
          className="ml-auto truncate text-[11px] text-muted-foreground tabular-nums"
        >
          {term
            ? t('artifactPreview.filteredRows', '{{visible}} / {{rows}} rows', stats)
            : t('artifactPreview.rowsCols', '{{rows}} rows · {{cols}} cols', stats)}
        </span>
      </div>
      {stats.cols > MAX_CSV_COLUMNS && !truncatedDismissed && (
        <ArtifactNoticeBar
          warning
          onDismiss={() => setTruncatedDismissed(true)}
          onSwitchToSource={onSwitchToSource}
        >
          {t(
            'artifactPreview.columnLimit',
            'Showing first {{limit}} of {{cols}} columns for performance.',
            { limit: MAX_CSV_COLUMNS, cols: stats.cols }
          )}
        </ArtifactNoticeBar>
      )}
      {raggedRowCount > 0 && !raggedDismissed && (
        <ArtifactNoticeBar warning onDismiss={() => setRaggedDismissed(true)}>
          {t('artifactPreview.raggedRows', 'Inconsistent column count detected in {{rows}} rows.', {
            rows: raggedRowCount
          })}
        </ArtifactNoticeBar>
      )}
    </>
  )
}
