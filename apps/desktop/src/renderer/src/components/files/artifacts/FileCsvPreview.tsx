import { isThreadArchived, type TableRangeSelection } from '@cowoo/shared'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { ArtifactPreviewProps } from '../file-preview-registry'
import { serializeUpdatedCsvCell } from '../studio/table/csv-serializer'
import { CsvSelectionActionBar } from '../studio/table/CsvSelectionActionBar'
import { useCsvRevisionDiff } from '../studio/table/use-csv-revision-diff'
import { useCsvSelection } from '../studio/table/use-csv-selection'
import { useDebouncedValue } from '../use-debounced-value'
import { ArtifactCsvTable, csvCellId, type CsvCell, type CsvSort } from './ArtifactCsvTable'
import { ArtifactStatusCard } from './ArtifactStatusCard'
import { CsvPreviewToolbar } from './CsvPreviewToolbar'
import { sourceDiagnostic } from './artifact-diagnostic'
import { compareCsvCells, parseCsv } from './csv-parser'
import { useArtifactCopy } from './use-artifact-copy'

export default function FileCsvPreview(props: ArtifactPreviewProps) {
  const { t } = useTranslation()
  const { content, kind, onSwitchToSource } = props
  const delimiter = kind === 'tsv' ? '\t' : ','
  const table = useMemo(() => parseCsv(content, delimiter), [content, delimiter])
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
  return <CsvViewer {...props} delimiter={delimiter} table={table} />
}

function CsvViewer({
  table,
  delimiter,
  tab,
  logicalPath,
  comparingRev,
  artifactId,
  searchInputRef,
  onContentChange,
  onSwitchToSource
}: ArtifactPreviewProps & {
  delimiter: ',' | '\t'
  table: Extract<ReturnType<typeof parseCsv>, { ok: true }>
}) {
  const { t } = useTranslation()
  const archived = useWorkspaceStore((s) =>
    tab?.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const { rows, widths, totalCols, raggedRowCount } = table
  const [query, setQuery] = useState('')
  const term = useDebouncedValue(query.toLocaleLowerCase(), 150)
  const [hasHeader, setHasHeader] = useState(true)
  const [sort, setSort] = useState<CsvSort>()
  const [selected, setSelected] = useState<CsvCell>()
  const [refineRef, setRefineRef] = useState<TableRangeSelection | null>(null)
  const { copied, copy } = useArtifactCopy()

  const headers = widths.map(
    (_, column) =>
      (hasHeader ? rows[0]?.[column] : '') ||
      t('artifactPreview.column', 'Col {{column}}', { column: column + 1 })
  )
  const sel = useCsvSelection({
    tab,
    logicalPath: logicalPath ?? tab?.path ?? '',
    rows,
    headers,
    hasHeader
  })
  const diffMap = useCsvRevisionDiff({
    threadId: tab?.threadId,
    artifactId,
    comparingRev,
    delimiter,
    rows
  })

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

  const selectedValue = selected ? (rows[selected.row]?.[selected.column] ?? '') : ''
  const selectedId = selected ? csvCellId(selected.row, selected.column) : ''
  const copySelected = () => void copy(selectedId, selectedValue)

  function handleEditCell(rowIdx: number, colIdx: number, value: string) {
    if (archived || !onContentChange) return
    const next = serializeUpdatedCsvCell(rows, rowIdx, colIdx, value, delimiter)
    if (next !== null) onContentChange(next)
  }

  return (
    <div className="@container relative flex h-full min-h-0 min-w-0 flex-col">
      <CsvPreviewToolbar
        searchInputRef={searchInputRef}
        query={query}
        term={term}
        hasHeader={hasHeader}
        hasSort={Boolean(sort)}
        stats={{ rows: rows.length - Number(hasHeader), cols: totalCols, visible: visible.length }}
        raggedRowCount={raggedRowCount}
        onQuery={setQuery}
        onToggleHeader={() => {
          setHasHeader(!hasHeader)
          setSort(undefined)
          setSelected(undefined)
          sel.setRange(null)
        }}
        onResetSort={() => setSort(undefined)}
        onSwitchToSource={onSwitchToSource}
      />
      <ArtifactCsvTable
        headers={headers}
        widths={widths}
        rows={rows}
        visible={visible}
        selected={selected}
        range={sel.range}
        diffMap={diffMap}
        sort={sort}
        hasHeader={hasHeader}
        copied={copied}
        editable={!archived && Boolean(onContentChange)}
        onSelect={(cell, extend) => {
          setSelected(cell)
          sel.selectCell(cell.row, cell.column, Boolean(extend))
        }}
        onSelectColumn={(col) => {
          setSelected({ row: Number(hasHeader), column: col })
          sel.selectColumn(col)
        }}
        onSelectRow={(row) => {
          setSelected({ row, column: 0 })
          sel.selectRow(row)
        }}
        onEditCell={handleEditCell}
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
      {sel.range && (
        <CsvSelectionActionBar
          tab={tab}
          copied={copied === selectedId}
          archived={archived}
          refineRef={refineRef}
          buildSelectionRef={sel.buildSelectionRef}
          onCopy={copySelected}
          onClear={() => {
            sel.setRange(null)
            setSelected(undefined)
            setRefineRef(null)
          }}
          onRefineChange={setRefineRef}
        />
      )}
    </div>
  )
}
