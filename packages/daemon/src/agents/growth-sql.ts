import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
export type DbRow = Record<string, unknown>

export const toSnake = (key: string): string => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
export const clampLimit = (val: number | undefined, fallback: number, max: number): number =>
  Math.max(1, Math.min(max, val ?? fallback))

export function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function camelizeRow<T>(row: DbRow, skipKeys?: ReadonlySet<string>): T {
  const out: DbRow = {}
  for (const [key, value] of Object.entries(row)) {
    if (skipKeys?.has(key)) continue
    out[key.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase())] = value ?? null
  }
  return out as T
}

export function buildWhere(
  filters: Record<string, SQLInputValue | undefined>,
  extraLiteral?: string
): { clause: string; params: SQLInputValue[] } {
  const parts: string[] = []
  const params: SQLInputValue[] = []
  for (const [column, value] of Object.entries(filters)) {
    if (value !== undefined) {
      parts.push(`${column} = ?`)
      params.push(value)
    }
  }
  if (extraLiteral) parts.push(extraLiteral)
  return { clause: parts.length > 0 ? `WHERE ${parts.join(' AND ')}` : '', params }
}

export abstract class GrowthTableStore {
  constructor(protected readonly db: DatabaseSync) {}
  protected countRows(table: string, clause: string, params: SQLInputValue[]): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM ${table} ${clause}`)
      .get(...params) as {
      count: number
    }
    return row.count
  }

  protected insertRow(
    table: string,
    row: Record<string, SQLInputValue>,
    conflictClause?: string
  ): void {
    const columns = Object.keys(row).map(toSnake)
    const placeholders = columns.map(() => '?').join(', ')
    const suffix = conflictClause ? ` ON CONFLICT DO UPDATE SET ${conflictClause}` : ''
    this.db
      .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})${suffix}`)
      .run(...Object.values(row))
  }
}
