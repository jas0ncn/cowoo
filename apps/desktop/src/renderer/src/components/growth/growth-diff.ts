export interface DiffLine {
  readonly kind: 'context' | 'add' | 'remove'
  readonly text: string
  readonly oldLine: number | null
  readonly newLine: number | null
}

const MAX_LCS_CELLS = 160_000

function splitLines(content: string | null): string[] {
  if (content === null || content.length === 0) return []
  return content.split(/\r?\n/)
}

function buildLcsDiff(before: readonly string[], after: readonly string[]): DiffLine[] {
  const m = before.length
  const n = after.length
  const dp = new Int32Array((m + 1) * (n + 1))
  const stride = n + 1

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      if (before[i] === after[j]) {
        dp[i * stride + j] = 1 + (dp[(i + 1) * stride + (j + 1)] ?? 0)
      } else {
        const down = dp[(i + 1) * stride + j] ?? 0
        const right = dp[i * stride + (j + 1)] ?? 0
        dp[i * stride + j] = down >= right ? down : right
      }
    }
  }

  const result: DiffLine[] = []
  let i = 0
  let j = 0
  let oldLine = 1
  let newLine = 1

  while (i < m && j < n) {
    const oldText = before[i] ?? ''
    const newText = after[j] ?? ''
    if (oldText === newText) {
      result.push({ kind: 'context', text: oldText, oldLine, newLine })
      i += 1
      j += 1
      oldLine += 1
      newLine += 1
    } else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + (j + 1)] ?? 0)) {
      result.push({ kind: 'remove', text: oldText, oldLine, newLine: null })
      i += 1
      oldLine += 1
    } else {
      result.push({ kind: 'add', text: newText, oldLine: null, newLine })
      j += 1
      newLine += 1
    }
  }

  while (i < m) {
    result.push({ kind: 'remove', text: before[i] ?? '', oldLine, newLine: null })
    i += 1
    oldLine += 1
  }
  while (j < n) {
    result.push({ kind: 'add', text: after[j] ?? '', oldLine: null, newLine })
    j += 1
    newLine += 1
  }

  return result
}

function buildFallbackDiff(before: readonly string[], after: readonly string[]): DiffLine[] {
  let prefix = 0
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1
  }
  let suffix = 0
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1
  }

  const result: DiffLine[] = []
  for (let i = 0; i < prefix; i += 1) {
    result.push({ kind: 'context', text: before[i] ?? '', oldLine: i + 1, newLine: i + 1 })
  }
  for (let i = prefix; i < before.length - suffix; i += 1) {
    result.push({ kind: 'remove', text: before[i] ?? '', oldLine: i + 1, newLine: null })
  }
  for (let j = prefix; j < after.length - suffix; j += 1) {
    result.push({ kind: 'add', text: after[j] ?? '', oldLine: null, newLine: j + 1 })
  }
  for (let k = 0; k < suffix; k += 1) {
    const oldIdx = before.length - suffix + k
    const newIdx = after.length - suffix + k
    result.push({
      kind: 'context',
      text: before[oldIdx] ?? '',
      oldLine: oldIdx + 1,
      newLine: newIdx + 1
    })
  }
  return result
}

export function computeLineDiff(
  beforeContent: string | null,
  afterContent: string | null
): DiffLine[] {
  const before = splitLines(beforeContent)
  const after = splitLines(afterContent)
  if (before.length * after.length > MAX_LCS_CELLS) {
    return buildFallbackDiff(before, after)
  }
  return buildLcsDiff(before, after)
}
