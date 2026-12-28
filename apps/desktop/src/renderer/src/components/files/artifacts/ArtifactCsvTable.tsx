import { ArrowDown, ArrowUp } from 'lucide-react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useRef, useState, type KeyboardEventHandler } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import type { CsvCellDiffMap } from '../studio/csv-cell-diff'
import { isCellInRange, usePointerDragFlag, type CsvRange } from '../studio/table/use-csv-selection'
import { ArtifactCsvCell } from './ArtifactCsvCell'

export interface CsvCell {
  row: number
  column: number
}
export interface CsvSort {
  column: number
  direction: 'asc' | 'desc'
}
export const csvCellId = (row: number, column: number) => `${row}:${column}`

const ROW_HEIGHT = 32
const ROW_NUMBER_WIDTH = 44

export function ArtifactCsvTable({
  headers,
  widths,
  rows,
  visible,
  selected,
  range = null,
  diffMap,
  sort,
  hasHeader,
  copied,
  editable = false,
  onSelect,
  onSelectColumn,
  onSelectRow,
  onEditCell,
  onSort,
  onCopy,
  onKeyDown
}: {
  headers: string[]
  widths: number[]
  rows: string[][]
  visible: number[]
  selected?: CsvCell
  range?: CsvRange | null
  diffMap?: CsvCellDiffMap | null
  sort?: CsvSort
  hasHeader: boolean
  copied?: string
  editable?: boolean
  onSelect(cell: CsvCell, extend?: boolean): void
  onSelectColumn?(column: number): void
  onSelectRow?(row: number): void
  onEditCell?(row: number, column: number, value: string): void
  onSort(column: number): void
  onCopy(id: string, value: string): void
  onKeyDown: KeyboardEventHandler<HTMLDivElement>
}) {
  const { t } = useTranslation()
  const scroll = useRef<HTMLDivElement>(null)
  const draggingRef = usePointerDragFlag()
  const [editing, setEditing] = useState<{ row: number; col: number; draft: string } | null>(null)
  const virtual = visible.length > 200
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
    scrollMargin: ROW_HEIGHT,
    enabled: virtual
  })
  const items = virtualizer.getVirtualItems()
  const before = Math.max(0, (items[0]?.start ?? ROW_HEIGHT) - ROW_HEIGHT)
  const after = Math.max(
    0,
    virtualizer.getTotalSize() - ((items.at(-1)?.end ?? ROW_HEIGHT) - ROW_HEIGHT)
  )
  const totalWidth = widths.reduce((total, width) => total + width, ROW_NUMBER_WIDTH)

  function commitEdit(advanceCol = false) {
    if (!editing) return
    onEditCell?.(editing.row, editing.col, editing.draft)
    const nextCol = editing.col + 1
    if (advanceCol && nextCol < headers.length) {
      setEditing({ row: editing.row, col: nextCol, draft: rows[editing.row]?.[nextCol] ?? '' })
      onSelect({ row: editing.row, column: nextCol }, false)
    } else setEditing(null)
  }

  const spacer = (height: number) =>
    height > 0 && (
      <tr aria-hidden="true">
        <td colSpan={headers.length + 1} style={{ height }} />
      </tr>
    )

  const renderRow = (row: number) => (
    <tr
      key={row}
      className={cn(
        'h-8 border-b border-border/60 even:bg-muted/20',
        diffMap?.addedRows.has(row) && 'bg-status-ready/15'
      )}
    >
      <th scope="row" className="sticky left-0 z-[1] bg-muted p-0 text-right font-normal">
        <button
          type="button"
          className="h-8 w-full px-1.5 text-right text-muted-foreground hover:bg-accent hover:text-foreground"
          onClick={() => onSelectRow?.(row)}
        >
          {row + (hasHeader ? 0 : 1)}
        </button>
      </th>
      {headers.map((_, column) => {
        const value = rows[row]?.[column] ?? ''
        const cell = csvCellId(row, column)
        const isEditing = editing?.row === row && editing.col === column
        return (
          <ArtifactCsvCell
            key={column}
            row={row}
            column={column}
            value={value}
            active={selected?.row === row && selected.column === column}
            inRange={isCellInRange(row, column, range)}
            prevValue={diffMap?.modifiedCells.get(cell)}
            copied={copied === cell}
            editable={editable}
            editingDraft={isEditing ? editing.draft : null}
            onSelect={(extend) => onSelect({ row, column }, extend)}
            onDragStart={(extend) => {
              draggingRef.current = true
              onSelect({ row, column }, extend)
            }}
            onDragEnter={() => {
              if (draggingRef.current) onSelect({ row, column }, true)
            }}
            onStartEdit={() => setEditing({ row, col: column, draft: value })}
            onDraftChange={(draft) => setEditing({ row, col: column, draft })}
            onCommitEdit={commitEdit}
            onCancelEdit={() => setEditing(null)}
            onCopy={() => onCopy(cell, value)}
          />
        )
      })}
    </tr>
  )

  return (
    <div ref={scroll} onKeyDown={onKeyDown} className="min-h-0 flex-1 overflow-auto">
      <table
        className="table-fixed border-separate border-spacing-0 text-xs"
        style={{ width: totalWidth }}
      >
        <colgroup>
          <col style={{ width: ROW_NUMBER_WIDTH }} />
          {widths.map((width, column) => (
            <col key={column} style={{ width }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-muted">
          <tr className="h-8">
            <th
              scope="col"
              className="sticky left-0 z-[1] border-b border-border bg-muted px-1 text-right"
            >
              #
            </th>
            {headers.map((header, column) => {
              const direction = sort?.column === column ? sort.direction : undefined
              const Icon = direction === 'asc' ? ArrowUp : ArrowDown
              return (
                <th
                  scope="col"
                  key={column}
                  aria-sort={
                    direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none'
                  }
                  className="border-r border-b border-border"
                >
                  <Button
                    variant="ghost"
                    size="xs"
                    className="flex w-full justify-start gap-1 rounded-none px-2"
                    title={header}
                    onClick={(event) => {
                      if (event.shiftKey || !onSelectColumn) onSort(column)
                      else onSelectColumn(column)
                    }}
                    onDoubleClick={() => onSort(column)}
                  >
                    <span className="truncate">{header}</span>
                    {direction && <Icon className="size-3 text-brand-text" />}
                  </Button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {virtual && spacer(before)}
          {virtual
            ? items.map(
                (item) => visible[item.index] !== undefined && renderRow(visible[item.index]!)
              )
            : visible.map(renderRow)}
          {virtual && spacer(after)}
        </tbody>
      </table>
      {!visible.length && (
        <p className="p-4 text-center text-xs text-muted-foreground">
          {t(
            rows.length === Number(hasHeader)
              ? 'artifactPreview.noDataRows'
              : 'artifactPreview.noMatches'
          )}
        </p>
      )}
    </div>
  )
}
