import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/**
 * Opens an external SQLite database strictly read-only for a short query and closes immediately
 * so Cowoo never blocks the source tool's WAL checkpoints or mutates external state.
 */
export function withReadonlySqlite<T>(dbPath: string, fn: (db: DatabaseSync) => T): T | null {
  if (!existsSync(dbPath)) return null
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA query_only = ON;')
    db.exec('PRAGMA busy_timeout = 800;')
    return fn(db)
  } catch {
    return null
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore close errors on transient external locks.
    }
  }
}

export function sqliteTableExists(db: DatabaseSync, tableName: string): boolean {
  const row = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?")
    .get(tableName)
  return Boolean(row)
}

export function sqliteTableColumns(db: DatabaseSync, tableName: string): Set<string> {
  if (!/^[a-zA-Z0-9_]+$/.test(tableName)) return new Set()
  try {
    const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name?: string }>
    return new Set(rows.map((row) => String(row.name ?? '')).filter(Boolean))
  } catch {
    return new Set()
  }
}
