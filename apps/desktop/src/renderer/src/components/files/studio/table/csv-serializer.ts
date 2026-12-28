function escapeField(value: string, delimiter: ',' | '\t'): string {
  const needsQuote =
    value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r')
  if (!needsQuote) return value
  return `"${value.replaceAll('"', '""')}"`
}

export function serializeCsv(rows: readonly (readonly string[])[], delimiter: ',' | '\t'): string {
  return rows
    .map((row) => row.map((cell) => escapeField(cell, delimiter)).join(delimiter))
    .join('\n')
}

export function serializeUpdatedCsvCell(
  rows: readonly (readonly string[])[],
  rowIdx: number,
  colIdx: number,
  value: string,
  delimiter: ',' | '\t'
): string | null {
  if ((rows[rowIdx]?.[colIdx] ?? '') === value) return null
  const nextRows = rows.map((row, idx) => {
    if (idx !== rowIdx) return row
    const copy = [...row]
    while (copy.length <= colIdx) copy.push('')
    copy[colIdx] = value
    return copy
  })
  return serializeCsv(nextRows, delimiter)
}
