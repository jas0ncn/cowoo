export interface ProfileDiffLine {
  readonly kind: 'same' | 'added' | 'removed'
  readonly text: string
}

export function diffProfileLines(previous: string, current: string): ProfileDiffLine[] {
  const left = previous.split(/\r?\n/).filter((line) => line.length > 0)
  const right = current.split(/\r?\n/).filter((line) => line.length > 0)
  const table = Array.from({ length: left.length + 1 }, () =>
    Array.from({ length: right.length + 1 }, () => 0)
  )
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      table[i]![j] =
        left[i] === right[j]
          ? (table[i + 1]?.[j + 1] ?? 0) + 1
          : Math.max(table[i + 1]?.[j] ?? 0, table[i]?.[j + 1] ?? 0)
    }
  }
  const result: ProfileDiffLine[] = []
  let i = 0
  let j = 0
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      result.push({ kind: 'same', text: left[i]! })
      i++
      j++
    } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) {
      result.push({ kind: 'removed', text: left[i]! })
      i++
    } else {
      result.push({ kind: 'added', text: right[j]! })
      j++
    }
  }
  while (i < left.length) result.push({ kind: 'removed', text: left[i++]! })
  while (j < right.length) result.push({ kind: 'added', text: right[j++]! })
  return result
}
