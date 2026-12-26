import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import { withTransaction } from './row-mappers.js'

export function migrateWooNames(db: DatabaseSync) {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 55').get()) return
    for (const suffix of [
      'turns',
      'report_sources',
      'work_operations',
      'work_changes',
      'private_coordinations',
      'private_sessions',
      'private_exchanges'
    ]) {
      db.exec(`ALTER TABLE chief_${suffix} RENAME TO woo_${suffix}`)
    }
    // Stable IDs also key native sessions, hidden threads, and on-disk agent memory.
    db.prepare("UPDATE projects SET name='Woo' WHERE id=? AND name='Chief'").run(
      WOO_STORAGE_PROJECT_ID
    )
    db.prepare("UPDATE threads SET title='Woo' WHERE id=? AND title='Chief'").run(WOO_THREAD_ID)
    db.prepare("UPDATE agents SET name='Woo' WHERE id=? AND name='Chief'").run(WOO_AGENT_ID)
    db.exec(`UPDATE messages SET origin_json = json_remove(
      json_set(origin_json,'$.wooDirectOwner',json_extract(origin_json,'$.chiefDirectOwner')),
      '$.chiefDirectOwner')
      WHERE thread_id='cowoo-chief-main' AND json_valid(origin_json) AND json_type(origin_json,'$.chiefDirectOwner')='object';
      UPDATE connector_providers SET allowlist_json = replace(allowlist_json, '"verifiedChiefAppId":', '"verifiedWooAppId":')
      WHERE allowlist_json LIKE '%verifiedChiefAppId%';`)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (55, ?)').run(Date.now())
  })
}
