import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { migrateMemory } from './migrate-memory.js'
import { migrateWooPreferences } from './migrate-woo-preferences.js'
import { migrateWooPlans } from './migrate-woo-plans.js'

it('upgrades the v56 Woo tables exactly once and leaves existing profile and planner data alone', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER)')
    migrateWooPreferences(db)
    migrateWooPlans(db)
    db.exec(`UPDATE woo_preferences SET shared_notes='old',draft='draft',ledger_json='{}',preferences_json='{}',revision=3;
 INSERT INTO woo_plans(id,creation_key,input_json,data) VALUES('p','k','{}','{}');`)
    const before = db.prepare('SELECT * FROM woo_preferences').get()
    migrateMemory(db)
    migrateMemory(db)
    expect(db.prepare('SELECT max(version) AS version FROM schema_migrations').get()?.version).toBe(
      57
    )
    expect(db.prepare('SELECT * FROM woo_preferences').get()).toEqual(before)
    expect(db.prepare('SELECT id FROM woo_plans').get()?.id).toBe('p')
    expect(db.prepare('SELECT * FROM memories').all()).toEqual([])
  } finally {
    db.close()
  }
})

it('rolls back a failed migration before recording its version', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(
      'CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER); CREATE TABLE memory_events(id TEXT)'
    )
    expect(() => migrateMemory(db)).toThrow()
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='memories'").get()).toBeUndefined()
    expect(db.prepare('SELECT * FROM schema_migrations').all()).toEqual([])
  } finally {
    db.close()
  }
})
