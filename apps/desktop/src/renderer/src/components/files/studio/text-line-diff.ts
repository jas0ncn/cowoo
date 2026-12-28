export interface DiffLine {
  readonly kind: 'equal' | 'add' | 'remove'
  readonly oldLine: number | null
  readonly newLine: number | null
  readonly text: string
}

const MAX_LCS_CELLS = 200_000

export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const a = beforeText.split(/\r?\n/)
  const b = afterText.split(/\r?\n/)

  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1

  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }

  const head: DiffLine[] = []
  for (let i = 0; i < start; i += 1) {
    head.push({ kind: 'equal', oldLine: i + 1, newLine: i + 1, text: a[i]! })
  }

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const middle: DiffLine[] = []

  if (midA.length * midB.length > MAX_LCS_CELLS) {
    midA.forEach((line, idx) =>
      middle.push({ kind: 'remove', oldLine: start + idx + 1, newLine: null, text: line })
    )
    midB.forEach((line, idx) =>
      middle.push({ kind: 'add', oldLine: null, newLine: start + idx + 1, text: line })
    )
  } else {
    const m = midA.length
    const n = midB.length
    const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1))
    for (let i = m - 1; i >= 0; i -= 1) {
      for (let j = n - 1; j >= 0; j -= 1) {
        dp[i]![j] =
          midA[i] === midB[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        middle.push({
          kind: 'equal',
          oldLine: start + i + 1,
          newLine: start + j + 1,
          text: midA[i]!
        })
        i += 1
        j += 1
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
        middle.push({ kind: 'remove', oldLine: start + i + 1, newLine: null, text: midA[i]! })
        i += 1
      } else {
        middle.push({ kind: 'add', oldLine: null, newLine: start + j + 1, text: midB[j]! })
        j += 1
      }
    }
    while (i < m) {
      middle.push({ kind: 'remove', oldLine: start + i + 1, newLine: null, text: midA[i]! })
      i += 1
    }
    while (j < n) {
      middle.push({ kind: 'add', oldLine: null, newLine: start + j + 1, text: midB[j]! })
      j += 1
    }
  }

  const tail: DiffLine[] = []
  for (let i = endA, j = endB; i < a.length && j < b.length; i += 1, j += 1) {
    tail.push({ kind: 'equal', oldLine: i + 1, newLine: j + 1, text: a[i]! })
  }

  return [...head, ...middle, ...tail]
}

export interface SplitDiffCell {
  readonly kind: 'equal' | 'add' | 'remove'
  readonly lineNum: number | null
  readonly text: string
}

export interface SplitDiffRow {
  readonly left: SplitDiffCell | null
  readonly right: SplitDiffCell | null
}

export function buildSplitDiffRows(lines: readonly DiffLine[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (line.kind === 'equal') {
      rows.push({
        left: { kind: 'equal', lineNum: line.oldLine, text: line.text },
        right: { kind: 'equal', lineNum: line.newLine, text: line.text }
      })
      i += 1
      continue
    }
    const removes: DiffLine[] = []
    const adds: DiffLine[] = []
    while (i < lines.length && lines[i]!.kind !== 'equal') {
      if (lines[i]!.kind === 'remove') removes.push(lines[i]!)
      else adds.push(lines[i]!)
      i += 1
    }
    const count = Math.max(removes.length, adds.length)
    for (let k = 0; k < count; k += 1) {
      const rem = removes[k]
      const add = adds[k]
      rows.push({
        left: rem ? { kind: 'remove', lineNum: rem.oldLine, text: rem.text } : null,
        right: add ? { kind: 'add', lineNum: add.newLine, text: add.text } : null
      })
    }
  }
  return rows
}
