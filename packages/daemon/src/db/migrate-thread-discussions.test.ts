import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from './cowoo-database.js'
import { migrateThreadDiscussions } from './migrate-thread-discussions.js'
import { ProjectRepository } from './project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-discussion-db-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(database.db, paths)
  const project = repository.createProject({
    name: 'Discussion DB Project',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const thread = repository.createThread({ projectId: project.id, title: 'T1' })
  return { database, thread }
}

describe('migrateThreadDiscussions', () => {
  it('registers migration v46, creates tables and indexes, and is idempotent', () => {
    const { database } = setupFixture()
    try {
      const migration = database.db
        .prepare('SELECT version FROM schema_migrations WHERE version = 46')
        .get() as { version: number } | undefined
      expect(migration?.version).toBe(46)

      const tables = database.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('thread_discussions', 'discussion_messages')"
        )
        .all() as { name: string }[]
      expect(tables.map((row) => row.name).toSorted()).toEqual([
        'discussion_messages',
        'thread_discussions'
      ])

      const uniqueIdx = database.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?")
        .get('idx_thread_discussions_single_active') as { name: string } | undefined
      expect(uniqueIdx?.name).toBe('idx_thread_discussions_single_active')

      const noticeCol = database.db
        .prepare(
          "SELECT name FROM pragma_table_info('messages') WHERE name = 'discussion_notice_json'"
        )
        .get() as { name: string } | undefined
      expect(noticeCol?.name).toBe('discussion_notice_json')
      const approvedCol = database.db
        .prepare(
          "SELECT name FROM pragma_table_info('thread_discussions') WHERE name = 'guard_approved_at'"
        )
        .get() as { name: string } | undefined
      expect(approvedCol?.name).toBe('guard_approved_at')

      migrateThreadDiscussions(database.db)
      migrateThreadDiscussions(database.db)
    } finally {
      database.close()
    }
  })

  it('enforces at most one active discussion per thread while allowing new ones after close', () => {
    const { database, thread } = setupFixture()
    try {
      const insert = database.db.prepare(
        `INSERT INTO thread_discussions (
           id, thread_id, topic, initiator_agent_id, status, participants_json, created_at, updated_at
         ) VALUES (?, ?, ?, 'a1', ?, '[]', 1000, 1000)`
      )

      insert.run('d1', thread.id, 'First', 'open')
      expect(() => insert.run('d2', thread.id, 'Second open', 'open')).toThrow()
      expect(() => insert.run('d3', thread.id, 'Second paused', 'paused_guard')).toThrow()

      database.db
        .prepare(
          "UPDATE thread_discussions SET status = 'closed', closed_at = 2000 WHERE id = 'd1'"
        )
        .run()

      insert.run('d4', thread.id, 'After close', 'open')
      const rows = database.db
        .prepare('SELECT id, status FROM thread_discussions WHERE thread_id = ? ORDER BY rowid')
        .all(thread.id) as { id: string; status: string }[]
      expect(rows).toEqual([
        { id: 'd1', status: 'closed' },
        { id: 'd4', status: 'open' }
      ])
    } finally {
      database.close()
    }
  })
})
