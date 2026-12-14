import { PanelTop, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactPreviewProps } from '../file-preview-registry'
import { useDebouncedValue } from '../use-debounced-value'
import { ArtifactCopyButton } from './ArtifactCopyButton'
import { ArtifactCsvTable, csvCellId, type CsvCell, type CsvSort } from './ArtifactCsvTable'
import { ArtifactIconButton } from './ArtifactIconButton'
import { ArtifactSearchInput } from './ArtifactSearchInput'
import { ArtifactNoticeBar, ArtifactStatusCard } from './ArtifactStatusCard'
import { sourceDiagnostic } from './artifact-diagnostic'
import { compareCsvCells, MAX_CSV_COLUMNS, parseCsv } from './csv-parser'
import { useArtifactCopy } from './use-artifact-copy'

export default function FileCsvPreview(props: ArtifactPreviewProps) {
  const { t } = useTranslation()
  const { content, kind, onSwitchToSource } = props
  const table = useMemo(() => parseCsv(content, kind === 'tsv' ? '\t' : ','), [content, kind])
  if (!table.ok) {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.csvError', 'Unable to parse this table')}
        diagnostic={sourceDiagnostic(content, t(`artifactPreview.${table.reason}`), table.line)}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  if (!table.rows.length) {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.csvEmpty', 'Empty table')}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  return <CsvViewer {...props} table={table} />
}

function CsvViewer({
  table,
  searchInputRef,
  onSwitchToSource
}: ArtifactPreviewProps & {
  table: Extract<ReturnType<typeof parseCsv>, { ok: true }>
}) {
  const { t } = useTranslation()
  const { rows, widths, totalCols, raggedRowCount } = table
  const [query, setQuery] = useState('')
  const term = useDebouncedValue(query.toLocaleLowerCase(), 150)
  const [hasHeader, setHasHeader] = useState(true)
  const [sort, setSort] = useState<CsvSort>()
  const [selected, setSelected] = useState<CsvCell>()
  const [truncatedDismissed, setTruncatedDismissed] = useState(false)
  const [raggedDismissed, setRaggedDismissed] = useState(false)
  const { copied, copy } = useArtifactCopy()
  const headers = widths.map(
    (_, column) =>
      (hasHeader ? rows[0]?.[column] : '') ||
      t('artifactPreview.column', 'Col {{column}}', { column: column + 1 })
  )
  const visible = useMemo(() => {
    const indices: number[] = []
    for (let row = Number(hasHeader); row < rows.length; row++) {
      if (!term || rows[row]?.some((cell) => cell.toLocaleLowerCase().includes(term)))
        indices.push(row)
    }
    if (sort)
      indices.sort((left, right) =>
        compareCsvCells(
          rows[left]?.[sort.column] ?? '',
          rows[right]?.[sort.column] ?? '',
          sort.direction
        )
      )
    return indices
  }, [rows, hasHeader, sort, term])
  const totalRows = rows.length - Number(hasHeader)
  const selectedValue = selected ? (rows[selected.row]?.[selected.column] ?? '') : ''
  const selectedId = selected ? csvCellId(selected.row, selected.column) : ''
  const copySelected = () => void copy(selectedId, selectedValue)
  const stats = { rows: totalRows, cols: totalCols, visible: visible.length }
  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex h-[34px] shrink-0 items-center gap-1 border-b border-border bg-muted/35 px-1.5">
        <ArtifactSearchInput
          inputRef={searchInputRef}
          label={t('artifactPreview.searchTable', 'Filter rows')}
          value={query}
          onChange={setQuery}
        />
        <ArtifactIconButton
          label={t('artifactPreview.headerRow', 'Header row')}
          aria-pressed={hasHeader}
          className={hasHeader ? 'bg-accent text-accent-foreground' : undefined}
          onClick={() => {
            setHasHeader(!hasHeader)
            setSort(undefined)
            setSelected(undefined)
          }}
        >
          <PanelTop />
        </ArtifactIconButton>
        {sort && (
          <ArtifactIconButton
            label={t('artifactPreview.resetSort', 'Reset sort')}
            onClick={() => setSort(undefined)}
          >
            <RotateCcw />
          </ArtifactIconButton>
        )}
        <span
          aria-live="polite"
          className="ml-auto truncate text-[11px] text-muted-foreground tabular-nums"
        >
          {term ? (
            t('artifactPreview.filteredRows', '{{visible}} / {{rows}} rows', stats)
          ) : (
            <>
              <span className="hidden @min-[420px]:inline">
                {t('artifactPreview.rowsCols', '{{rows}} rows · {{cols}} cols', stats)}
              </span>
              <span className="@min-[420px]:hidden">
                {totalRows}×{totalCols}
              </span>
            </>
          )}
        </span>
      </div>
      {totalCols > MAX_CSV_COLUMNS && !truncatedDismissed && (
        <ArtifactNoticeBar
          warning
          onDismiss={() => setTruncatedDismissed(true)}
          onSwitchToSource={onSwitchToSource}
        >
          {t(
            'artifactPreview.columnLimit',
            'Showing first {{limit}} of {{cols}} columns for performance.',
            { limit: MAX_CSV_COLUMNS, cols: totalCols }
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
      <ArtifactCsvTable
        headers={headers}
        widths={widths}
        rows={rows}
        visible={visible}
        selected={selected}
        sort={sort}
        hasHeader={hasHeader}
        copied={copied}
        onSelect={setSelected}
        onSort={(column) =>
          setSort(
            sort?.column !== column
              ? { column, direction: 'asc' }
              : sort.direction === 'asc'
                ? { column, direction: 'desc' }
                : undefined
          )
        }
        onCopy={(id, value) => void copy(id, value)}
        onKeyDown={(event) => {
          if (
            !selected ||
            !(event.metaKey || event.ctrlKey) ||
            event.key.toLowerCase() !== 'c' ||
            !window.getSelection()?.isCollapsed
          )
            return
          event.preventDefault()
          copySelected()
        }}
      />
      {selected && (
        <div className="flex min-h-7 shrink-0 items-center gap-2 border-t border-border bg-muted/35 px-2 text-xs">
          <span className="max-w-[35%] shrink-0 truncate text-muted-foreground">
            {t('artifactPreview.cellPosition', 'R{{row}} · {{column}}', {
              row: selected.row + (hasHeader ? 0 : 1),
              column: headers[selected.column]
            })}
          </span>
          <span className="max-h-20 min-w-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-all font-mono">
            {selectedValue}
          </span>
          <ArtifactCopyButton
            label={t('artifactPreview.copyValue', 'Copy value')}
            copied={copied === selectedId}
            onCopy={copySelected}
          />
        </div>
      )}
    </div>
  )
}
