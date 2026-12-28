import { describe, expect, it } from 'vitest'
import { buildSplitDiffRows, computeLineDiff } from './text-line-diff'
import { computeCsvCellDiff } from './csv-cell-diff'

describe('studio pure diff utilities', () => {
  it('computes unified line diffs with additions, removals, and preserved line numbers', () => {
    const diff = computeLineDiff('a\nb\nc', 'a\nb2\nc\nd')
    expect(diff).toEqual([
      { kind: 'equal', oldLine: 1, newLine: 1, text: 'a' },
      { kind: 'remove', oldLine: 2, newLine: null, text: 'b' },
      { kind: 'add', oldLine: null, newLine: 2, text: 'b2' },
      { kind: 'equal', oldLine: 3, newLine: 3, text: 'c' },
      { kind: 'add', oldLine: null, newLine: 4, text: 'd' }
    ])
    const split = buildSplitDiffRows(diff)
    expect(split).toEqual([
      {
        left: { kind: 'equal', lineNum: 1, text: 'a' },
        right: { kind: 'equal', lineNum: 1, text: 'a' }
      },
      {
        left: { kind: 'remove', lineNum: 2, text: 'b' },
        right: { kind: 'add', lineNum: 2, text: 'b2' }
      },
      {
        left: { kind: 'equal', lineNum: 3, text: 'c' },
        right: { kind: 'equal', lineNum: 3, text: 'c' }
      },
      {
        left: null,
        right: { kind: 'add', lineNum: 4, text: 'd' }
      }
    ])
  })

  it('detects added CSV rows, removed row count, and modified cells', () => {
    const diff = computeCsvCellDiff(
      [
        ['Channel', 'Rate'],
        ['Search', '4.2%']
      ],
      [
        ['Channel', 'Rate'],
        ['Search', '5.1%'],
        ['Social', '3.0%']
      ]
    )
    expect(diff.addedRows.has(2)).toBe(true)
    expect(diff.removedRowCount).toBe(0)
    expect(diff.modifiedCells.get('1:1')).toBe('4.2%')
    expect(diff.modifiedCells.has('1:0')).toBe(false)

    const shrink = computeCsvCellDiff([['A'], ['1'], ['2']], [['A']])
    expect(shrink.removedRowCount).toBe(2)
  })
})
