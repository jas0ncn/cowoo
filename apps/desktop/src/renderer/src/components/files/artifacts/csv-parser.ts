export const MAX_CSV_COLUMNS = 100

interface CsvTable {
  ok: true
  rows: string[][]
  totalCols: number
  widths: number[]
  raggedRowCount: number
}

type CsvFailure = {
  ok: false
  line: number
  reason: 'unclosedQuote' | 'unexpectedQuote' | 'afterQuote'
}

export function parseCsv(content: string, delimiter: ',' | '\t'): CsvTable | CsvFailure {
  const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const rows: string[][] = []
  let row: string[] = []
  let columns = 0
  let totalCols = 0
  let headerCols = 0
  let raggedRowCount = 0
  let line = 1
  let quoteStart = 1
  let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start'
  let field = ''

  function finishField() {
    if (columns < MAX_CSV_COLUMNS) row.push(field)
    columns++
    state = 'start'
    field = ''
  }

  function finishRow() {
    finishField()
    if (!rows.length) headerCols = columns
    if (columns !== headerCols) raggedRowCount++
    totalCols = Math.max(totalCols, columns)
    rows.push(row)
    row = []
    columns = 0
  }

  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (state === 'quoted') {
      if (char === '"') {
        if (text[index + 1] === '"') {
          if (columns < MAX_CSV_COLUMNS) field += '"'
          index++
        } else {
          state = 'closed'
        }
      } else if (columns < MAX_CSV_COLUMNS) {
        field += char
      }
    } else if (char === delimiter) {
      finishField()
    } else if (char === '\n') {
      finishRow()
    } else if (state === 'closed') {
      return { ok: false, line, reason: 'afterQuote' }
    } else if (char === '"') {
      if (state !== 'start') return { ok: false, line, reason: 'unexpectedQuote' }
      state = 'quoted'
      quoteStart = line
    } else {
      state = 'plain'
      if (columns < MAX_CSV_COLUMNS) field += char
    }
    if (char === '\n') line++
  }
  if (state === 'quoted') return { ok: false, line: quoteStart, reason: 'unclosedQuote' }
  if (text.length && (!text.endsWith('\n') || columns > 0)) finishRow()
  const widths = Array<number>(Math.min(totalCols, MAX_CSV_COLUMNS)).fill(88)
  for (const sample of rows.slice(0, 201)) {
    sample.forEach((cell, index) => {
      widths[index] = Math.max(widths[index] ?? 88, Math.min(280, 28 + cell.length * 7))
    })
  }
  return { ok: true, rows, totalCols, widths, raggedRowCount }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const numericCell = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/

function numberValue(cell: string) {
  return Number(cell.replaceAll(',', '').replace(/%$/, '')) / (cell.endsWith('%') ? 100 : 1)
}

export function compareCsvCells(a: string, b: string, direction: 'asc' | 'desc') {
  const left = a.trim()
  const right = b.trim()
  if (!left || !right) return Number(!left) - Number(!right)
  const leftNumeric = numericCell.test(left)
  const rightNumeric = numericCell.test(right)
  const leftNumber = leftNumeric ? numberValue(left) : NaN
  const rightNumber = rightNumeric ? numberValue(right) : NaN
  const leftFinite = Number.isFinite(leftNumber)
  const rightFinite = Number.isFinite(rightNumber)
  const order =
    leftFinite && rightFinite
      ? leftNumber - rightNumber
      : leftFinite !== rightFinite
        ? Number(rightFinite) - Number(leftFinite)
        : collator.compare(left, right)
  return direction === 'asc' ? order : -order
}
