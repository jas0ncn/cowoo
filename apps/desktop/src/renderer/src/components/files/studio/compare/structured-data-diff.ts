export type StructuredDiffKind = 'added' | 'removed' | 'modified' | 'unchanged'

export interface StructuredDiffEntry {
  readonly path: string
  readonly kind: StructuredDiffKind
  readonly before?: string
  readonly after?: string
}

export interface StructuredDiffResult {
  readonly ok: true
  readonly entries: readonly StructuredDiffEntry[]
  readonly added: number
  readonly removed: number
  readonly modified: number
  readonly unchanged: number
}

export type StructuredDiffOutcome =
  | StructuredDiffResult
  | { readonly ok: false; readonly message: string }

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatChildPath(parent: string, key: string, isArray: boolean): string {
  if (isArray) return `${parent}[${key}]`
  if (!parent) return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key)
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) return `${parent}.${key}`
  return `${parent}[${JSON.stringify(key)}]`
}

function formatLeafValue(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value)
  }
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function diffValues(
  before: unknown,
  after: unknown,
  path: string,
  out: StructuredDiffEntry[]
): void {
  if (Object.is(before, after)) {
    if (isPlainRecord(before)) {
      const keys = Object.keys(before)
      if (keys.length === 0) {
        out.push({ path: path || '$', kind: 'unchanged', before: '{}', after: '{}' })
        return
      }
      for (const key of keys) {
        diffValues(before[key], before[key], formatChildPath(path, key, false), out)
      }
      return
    }
    if (Array.isArray(before)) {
      if (before.length === 0) {
        out.push({ path: path || '$', kind: 'unchanged', before: '[]', after: '[]' })
        return
      }
      before.forEach((item, index) => {
        diffValues(item, item, formatChildPath(path || '$', String(index), true), out)
      })
      return
    }
    const text = formatLeafValue(before)
    out.push({ path: path || '$', kind: 'unchanged', before: text, after: text })
    return
  }

  if (isPlainRecord(before) && isPlainRecord(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    for (const key of keys) {
      const nextPath = formatChildPath(path, key, false)
      const inBefore = Object.prototype.hasOwnProperty.call(before, key)
      const inAfter = Object.prototype.hasOwnProperty.call(after, key)
      if (!inBefore && inAfter) {
        out.push({ path: nextPath, kind: 'added', after: formatLeafValue(after[key]) })
      } else if (inBefore && !inAfter) {
        out.push({ path: nextPath, kind: 'removed', before: formatLeafValue(before[key]) })
      } else {
        diffValues(before[key], after[key], nextPath, out)
      }
    }
    return
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length)
    for (let i = 0; i < maxLen; i += 1) {
      const nextPath = formatChildPath(path || '$', String(i), true)
      if (i >= before.length) {
        out.push({ path: nextPath, kind: 'added', after: formatLeafValue(after[i]) })
      } else if (i >= after.length) {
        out.push({ path: nextPath, kind: 'removed', before: formatLeafValue(before[i]) })
      } else {
        diffValues(before[i], after[i], nextPath, out)
      }
    }
    return
  }

  out.push({
    path: path || '$',
    kind: 'modified',
    before: formatLeafValue(before),
    after: formatLeafValue(after)
  })
}

async function parseStructuredSource(source: string, kind: 'json' | 'yaml'): Promise<unknown> {
  const clean = source.replace(/^\uFEFF/, '')
  if (!clean.trim()) return {}
  if (kind === 'json') return JSON.parse(clean)
  const { parseAllDocuments } = await import('yaml')
  const docs = parseAllDocuments(clean, { prettyErrors: false })
  const firstError = docs.find((doc) => doc.errors.length)?.errors[0]
  if (firstError) throw new Error(firstError.message)
  const values = docs.map((doc) => doc.toJS({ maxAliasCount: 100 }))
  return values.length <= 1 ? (values[0] ?? {}) : values
}

export async function computeStructuredDiff(
  beforeText: string,
  afterText: string,
  kind: 'json' | 'yaml'
): Promise<StructuredDiffOutcome> {
  try {
    const [beforeVal, afterVal] = await Promise.all([
      parseStructuredSource(beforeText, kind),
      parseStructuredSource(afterText, kind)
    ])
    const entries: StructuredDiffEntry[] = []
    diffValues(beforeVal, afterVal, '', entries)
    let added = 0
    let removed = 0
    let modified = 0
    let unchanged = 0
    for (const entry of entries) {
      if (entry.kind === 'added') added += 1
      else if (entry.kind === 'removed') removed += 1
      else if (entry.kind === 'modified') modified += 1
      else unchanged += 1
    }
    return { ok: true, entries, added, removed, modified, unchanged }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error)
    }
  }
}
