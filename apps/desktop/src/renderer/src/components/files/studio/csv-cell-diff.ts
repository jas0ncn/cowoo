export interface CsvCellDiffMap {
  readonly addedRows: ReadonlySet<number>
  readonly modifiedCells: ReadonlyMap<string, string> // "row:col" -> previous value
  readonly removedRowCount: number
}

export function computeCsvCellDiff(
  beforeRows: readonly (readonly string[])[],
  afterRows: readonly (readonly string[])[]
): CsvCellDiffMap {
  const addedRows = new Set<number>()
  const modifiedCells = new Map<string, string>()

  for (let r = 0; r < afterRows.length; r += 1) {
    const afterRow = afterRows[r] ?? []
    const beforeRow = beforeRows[r]
    if (!beforeRow) {
      addedRows.add(r)
      continue
    }
    const maxCols = Math.max(beforeRow.length, afterRow.length)
    for (let c = 0; c < maxCols; c += 1) {
      const prev = beforeRow[c] ?? ''
      const curr = afterRow[c] ?? ''
      if (prev !== curr) {
        modifiedCells.set(`${r}:${c}`, prev)
      }
    }
  }
  const removedRowCount = Math.max(0, beforeRows.length - afterRows.length)
  return { addedRows, modifiedCells, removedRowCount }
}
