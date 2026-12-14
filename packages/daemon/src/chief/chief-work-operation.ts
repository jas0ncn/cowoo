import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export function chiefWorkOperation<T>(
  db: DatabaseSync,
  requestId: string,
  kind: 'supersede' | 'dispatch' | 'thread' | 'project' | 'team',
  key: string,
  input: object
) {
  const identity = { requestId, kind, key }
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const find = () => {
    const row = db
      .prepare(`SELECT fingerprint, directory, result_json AS result
      FROM chief_work_operations
      WHERE request_id = $requestId AND kind = $kind AND operation_key = $key`)
      .get(identity) as
      | { fingerprint: string; directory: string | null; result: string | null }
      | undefined
    if (!row) return null
    if (row.fingerprint !== fingerprint)
      throw new Error('This operation key was used with different arguments.')
    return { directory: row.directory, result: row.result ? (JSON.parse(row.result) as T) : null }
  }
  return {
    find,
    reserveDirectory(directory: string | null) {
      db.prepare(`INSERT OR IGNORE INTO chief_work_operations
        (request_id, kind, operation_key, fingerprint, directory)
        VALUES ($requestId, $kind, $key, $fingerprint, $directory)`).run({
        ...identity,
        fingerprint,
        directory
      })
      return find()!
    },
    setDirectory(directory: string) {
      db.prepare(`UPDATE chief_work_operations SET directory = $directory
        WHERE request_id = $requestId AND kind = $kind AND operation_key = $key
        AND result_json IS NULL`).run({ ...identity, directory })
      return find()!
    },
    record(result: T) {
      db.prepare(`INSERT INTO chief_work_operations
        (request_id, kind, operation_key, fingerprint, result_json)
        VALUES ($requestId, $kind, $key, $fingerprint, $result)
        ON CONFLICT(request_id, kind, operation_key)
        DO UPDATE SET result_json = excluded.result_json WHERE result_json IS NULL`).run({
        ...identity,
        fingerprint,
        result: JSON.stringify(result)
      })
      return result
    }
  }
}
