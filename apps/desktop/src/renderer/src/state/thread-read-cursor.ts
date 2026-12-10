export const BASELINE_KEY = '__baseline__'

export interface ReadCursor {
  readonly at: number
  readonly id: string | null
}

export type StoredReadValue = number | ReadCursor

export const ZERO_READ_CURSOR: ReadCursor = { at: 0, id: null }

export function parseReadCursor(value: StoredReadValue | undefined): ReadCursor | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? { at: value, id: null } : null
  }
  if (
    value &&
    typeof value === 'object' &&
    typeof value.at === 'number' &&
    Number.isFinite(value.at) &&
    value.at >= 0
  ) {
    return {
      at: value.at,
      id: typeof value.id === 'string' && value.id.length > 0 ? value.id : null
    }
  }
  return null
}

export function readCursor(state: Record<string, StoredReadValue>, threadId: string): ReadCursor {
  return (
    parseReadCursor(state[threadId]) ?? parseReadCursor(state[BASELINE_KEY]) ?? ZERO_READ_CURSOR
  )
}

export function compareReadCursor(a: ReadCursor, b: ReadCursor): number {
  if (a.at !== b.at) return a.at - b.at
  if (a.id === b.id) return 0
  if (a.id === null) return 1
  if (b.id === null) return -1
  return a.id < b.id ? -1 : 1
}

export function isCompletionUnread(
  completion: { readonly id: string; readonly completedAt: number },
  cursor: ReadCursor
): boolean {
  if (completion.completedAt > cursor.at) return true
  if (completion.completedAt < cursor.at) return false
  if (cursor.id === null) return false
  return completion.id > cursor.id
}

export function computeMinReadWatermark(state: Record<string, StoredReadValue>): number {
  const baseline = parseReadCursor(state[BASELINE_KEY])?.at ?? 0
  let min = baseline > 0 ? baseline : Number.POSITIVE_INFINITY
  for (const [key, value] of Object.entries(state)) {
    if (key === BASELINE_KEY) continue
    const parsed = parseReadCursor(value)
    if (!parsed) continue
    if (parsed.at < min) min = parsed.at
  }
  return Number.isFinite(min) ? Math.max(0, Math.floor(min)) : 0
}
