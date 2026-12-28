import { describe, expect, it } from 'vitest'
import { serializeCsv } from './csv-serializer'
import { columnIndexToLetters, formatCsvRangeLabel } from './use-csv-selection'

describe('CSV serializer and range helpers', () => {
  it('escapes quotes, delimiters, and newlines per RFC-4180', () => {
    const csv = serializeCsv(
      [
        ['Name', 'Note'],
        ['Alice', 'Hello, "world"'],
        ['Bob', 'Line1\nLine2']
      ],
      ','
    )
    expect(csv).toBe('Name,Note\nAlice,"Hello, ""world"""\nBob,"Line1\nLine2"')
  })

  it('formats column letters and range labels accurately', () => {
    expect(columnIndexToLetters(0)).toBe('A')
    expect(columnIndexToLetters(25)).toBe('Z')
    expect(columnIndexToLetters(26)).toBe('AA')
    expect(formatCsvRangeLabel({ startRow: 1, endRow: 5, startCol: 2, endCol: 3 }, true, 5)).toBe(
      'C1:D5'
    )
  })
})
