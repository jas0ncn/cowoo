import { displayWorkspacePath, type TableRangeSelection } from '@cowoo/shared'
import { useEffect, useRef, useState } from 'react'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'

export interface CsvRange {
  startRow: number
  endRow: number
  startCol: number
  endCol: number
}

export function isCellInRange(row: number, col: number, range: CsvRange | null): boolean {
  if (!range) return false
  return (
    row >= range.startRow && row <= range.endRow && col >= range.startCol && col <= range.endCol
  )
}

export function usePointerDragFlag() {
  const draggingRef = useRef(false)
  useEffect(() => {
    const stop = () => {
      draggingRef.current = false
    }
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    return () => {
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
  }, [])
  return draggingRef
}

export function columnIndexToLetters(col: number): string {
  let n = col + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

export function formatCsvRangeLabel(
  range: CsvRange,
  hasHeader: boolean,
  totalCols: number
): string {
  const rowOffset = hasHeader ? 0 : 1
  const r1 = range.startRow + rowOffset
  const r2 = range.endRow + rowOffset
  const c1 = columnIndexToLetters(range.startCol)
  const c2 = columnIndexToLetters(range.endCol)
  if (range.startRow === range.endRow && range.startCol === range.endCol) {
    return `${c1}${r1}`
  }
  if (range.startCol === 0 && range.endCol === totalCols - 1 && range.startRow === range.endRow) {
    return `Row ${r1}`
  }
  return `${c1}${r1}:${c2}${r2}`
}

export function useCsvSelection({
  tab,
  logicalPath,
  rows,
  headers,
  hasHeader
}: {
  tab?: WorkspaceFileTab
  logicalPath: string
  rows: readonly (readonly string[])[]
  headers: readonly string[]
  hasHeader: boolean
}) {
  const [range, setRange] = useState<CsvRange | null>(null)
  const [anchor, setAnchor] = useState<{ row: number; col: number } | null>(null)

  useEffect(() => {
    if (tab?.focusSelection?.kind === 'table-range') {
      setRange({
        startRow: tab.focusSelection.startRow,
        endRow: tab.focusSelection.endRow,
        startCol: tab.focusSelection.startCol,
        endCol: tab.focusSelection.endCol
      })
    }
  }, [tab?.focusSelection, tab?.focusSelectionSeq])

  function selectCell(row: number, col: number, extend: boolean) {
    if (extend && anchor) {
      setRange({
        startRow: Math.min(anchor.row, row),
        endRow: Math.max(anchor.row, row),
        startCol: Math.min(anchor.col, col),
        endCol: Math.max(anchor.col, col)
      })
      return
    }
    setAnchor({ row, col })
    setRange({ startRow: row, endRow: row, startCol: col, endCol: col })
  }

  function selectColumn(col: number) {
    const firstRow = Number(hasHeader)
    const lastRow = Math.max(firstRow, rows.length - 1)
    setAnchor({ row: firstRow, col })
    setRange({ startRow: firstRow, endRow: lastRow, startCol: col, endCol: col })
  }

  function selectRow(row: number) {
    const lastCol = Math.max(0, headers.length - 1)
    setAnchor({ row, col: 0 })
    setRange({ startRow: row, endRow: row, startCol: 0, endCol: lastCol })
  }

  function buildSelectionRef(): TableRangeSelection | null {
    if (!range) return null
    const label = formatCsvRangeLabel(range, hasHeader, headers.length)
    const selectedHeaders: string[] = []
    for (let c = range.startCol; c <= range.endCol; c += 1) {
      selectedHeaders.push((headers[c] ?? columnIndexToLetters(c)).slice(0, 120))
    }
    const sampleRows: string[][] = []
    const totalSelectedRows = range.endRow - range.startRow + 1
    for (let r = range.startRow; r <= range.endRow && sampleRows.length < 10; r += 1) {
      const cells: string[] = []
      for (let c = range.startCol; c <= range.endCol && cells.length < 32; c += 1) {
        cells.push((rows[r]?.[c] ?? '').slice(0, 300))
      }
      sampleRows.push(cells)
    }
    const fileName = logicalPath.split(/[\\/]/).pop() ?? 'table.csv'
    return {
      id: crypto.randomUUID(),
      kind: 'table-range',
      artifactPath: logicalPath,
      displayPath: displayWorkspacePath(logicalPath),
      fileName,
      label,
      rangeLabel: label,
      startRow: range.startRow,
      endRow: range.endRow,
      startCol: range.startCol,
      endCol: range.endCol,
      headers: selectedHeaders,
      rowCount: totalSelectedRows,
      sampleRows
    }
  }

  return {
    range,
    setRange,
    selectCell,
    selectColumn,
    selectRow,
    buildSelectionRef
  }
}
