import { expect, it } from 'vitest'
import { compareCsvCells, MAX_CSV_COLUMNS, parseCsv } from './csv-parser'

it('decodes BOM, CRLF, escaped quotes, delimited fields and multiline CSV', () => {
  expect(parseCsv('\uFEFFa,b\r\n"a,b","x""y\r\nz"\r\n', ',')).toMatchObject({
    ok: true,
    rows: [
      ['a', 'b'],
      ['a,b', 'x"y\nz']
    ],
    totalCols: 2,
    raggedRowCount: 0
  })
})

it('preserves trailing empty fields and quoted delimiters in TSV', () => {
  expect(parseCsv('a\tb\tc\r"x\ty"\t\t', '\t')).toMatchObject({
    ok: true,
    rows: [
      ['a', 'b', 'c'],
      ['x\ty', '', '']
    ],
    totalCols: 3
  })
})

it('reports a multiline unclosed field at the opening quote', () => {
  expect(parseCsv('a,b\n"one\nmore",two\nmissing,"quote\nhere', ',')).toEqual({
    ok: false,
    line: 4,
    reason: 'unclosedQuote'
  })
  expect(parseCsv('a,"b"x', ',')).toEqual({ ok: false, line: 1, reason: 'afterQuote' })
})

it('retains raw width and ragged counts while capping stored columns', () => {
  const input = Array.from({ length: MAX_CSV_COLUMNS + 2 }, (_, index) => index).join(',')
  const result = parseCsv(`a,b\n${input}\nx`, ',')
  expect(result).toMatchObject({ ok: true, totalCols: MAX_CSV_COLUMNS + 2, raggedRowCount: 2 })
  if (!result.ok) throw new Error('Expected table')
  expect(result.rows[1]).toHaveLength(MAX_CSV_COLUMNS)
  expect(result.widths).toHaveLength(MAX_CSV_COLUMNS)
})

it('orders numbers and percentages numerically and keeps blanks last in both directions', () => {
  const values = ['1,002', '10', '2', '1%', '0.5', ' ', '']
  expect(values.toSorted((a, b) => compareCsvCells(a, b, 'asc'))).toEqual([
    '1%',
    '0.5',
    '2',
    '10',
    '1,002',
    ' ',
    ''
  ])
  expect(values.toSorted((a, b) => compareCsvCells(a, b, 'desc'))).toEqual([
    '1,002',
    '10',
    '2',
    '0.5',
    '1%',
    ' ',
    ''
  ])
  expect(compareCsvCells('item2', 'item10', 'asc')).toBeLessThan(0)
})
