import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isThreadArchived } from '@cowoo/shared'
import { CowooDatabase } from './cowoo-database.js'
import { migrateThreadArchive } from './migrate-thread-archive.js'
import { ProjectRepository } from './project-repository.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-thread-archive-db-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(database.db, paths)
  const project = repository.createProject({
    name: 'Archive Project',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const manager = repository.listProjectAgents(project.id)[0]!
  return { database, repository, project, manager }
}

describe('migrateThreadArchive & ProjectRepository archive invariants', () => {
  it('registers migration v30, backfills archived_at for legacy archived rows, and is idempotent', () => {
    const { database, project } = setupFixture()
    try {
      const hasMigration = database.db
        .prepare('SELECT version FROM schema_migrations WHERE version = 30')
        .get() as { version: number } | undefined
      expect(hasMigration?.version).toBe(30)

      const hasIndex = database.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?")
        .get('idx_threads_project_archived') as { name: string } | undefined
      expect(hasIndex?.name).toBe('idx_threads_project_archived')

      // Simulate pre-v30 state with an archived row missing archived_at.
      database.db.prepare('DELETE FROM schema_migrations WHERE version = 30').run()
      database.db
        .prepare(
          `INSERT INTO threads (id, project_id, title, title_source, workspace_mode, worktrees_json, status, created_at, updated_at)
           VALUES ('legacy-archived', ?, 'Legacy', 'manual', 'local', '[]', 'archived', 1000, 2500)`
        )
        .run(project.id)

      migrateThreadArchive(database.db)
      migrateThreadArchive(database.db)

      const row = database.db
        .prepare('SELECT archived_at FROM threads WHERE id = ?')
        .get('legacy-archived') as { archived_at: number | null }
      expect(row.archived_at).toBe(2500)
    } finally {
      database.close()
    }
  })

  it('preserves updated_at and last_user_message_at across archive/unarchive and supports restorePinned', () => {
    const { database, repository, project, manager } = setupFixture()
    try {
      const thread = repository.createThread({ projectId: project.id, title: 'Pinned Work' })
      repository.updateThread(thread.id, { pinned: true })
      repository.touchThreadUserMessage(thread.id, 123456)
      insertMessageRow(database.db, createUserMessage(thread.id, manager.id, 'hello', 123456))

      const before = repository.getThreadById(thread.id)!
      const archived = repository.archiveTaskThread(thread.id, 999999)
      expect('thread' in archived).toBe(true)
      if (!('thread' in archived)) return

      expect(archived.previousPinned).toBe(true)
      expect(archived.thread.status).toBe('archived')
      expect(archived.thread.archivedAt).toBe(999999)
      expect(archived.thread.pinned).toBe(false)
      expect(archived.thread.updatedAt).toBe(before.updatedAt)
      expect(archived.thread.lastUserMessageAt).toBe(before.lastUserMessageAt)
      expect(archived.thread.activity?.latestTextMessage?.text).toBe('hello')
      expect(isThreadArchived(archived.thread)).toBe(true)

      // Idempotent archive does not overwrite archivedAt or previousPinned.
      const again = repository.archiveTaskThread(thread.id, 1111111)
      expect('thread' in again).toBe(true)
      if ('thread' in again) {
        expect(again.thread.archivedAt).toBe(999999)
        expect(again.previousPinned).toBe(false)
      }

      // Undo restores pinned=true and preserves timestamps.
      const undone = repository.unarchiveTaskThread(thread.id, true)
      expect('thread' in undone).toBe(true)
      if ('thread' in undone) {
        expect(undone.thread.status).toBe('idle')
        expect(undone.thread.archivedAt).toBeNull()
        expect(undone.thread.pinned).toBe(true)
        expect(undone.thread.updatedAt).toBe(before.updatedAt)
        expect(undone.thread.lastUserMessageAt).toBe(before.lastUserMessageAt)
      }

      // Archive again and perform normal unarchive (restorePinned=false): pinned remains false.
      repository.archiveTaskThread(thread.id, 2000000)
      const normalUnarchived = repository.unarchiveTaskThread(thread.id, false)
      expect('thread' in normalUnarchived).toBe(true)
      if ('thread' in normalUnarchived) {
        expect(normalUnarchived.thread.pinned).toBe(false)
        expect(normalUnarchived.thread.status).toBe('idle')
        expect(normalUnarchived.thread.archivedAt).toBeNull()
      }
    } finally {
      database.close()
    }
  })

  it('rejects direct chats and preserves child thread archive states across project archive/restore', async () => {
    const { database, repository, project, manager } = setupFixture()
    try {
      const directThread = repository.getOrCreateDirectThread(project.id, manager.id)!
      expect(repository.archiveTaskThread(directThread.id)).toEqual({ error: 'direct_chat' })
      expect(repository.unarchiveTaskThread(directThread.id)).toEqual({ error: 'direct_chat' })

      const activeThread = repository.createThread({ projectId: project.id, title: 'Active Child' })
      const archivedThread = repository.createThread({
        projectId: project.id,
        title: 'Archived Child'
      })
      const reply = {
        ...createStreamingAgentMessage(archivedThread.id, manager.id, 5000),
        status: 'done' as const,
        content: 'Ready'
      }
      insertMessageRow(database.db, reply)
      database.db
        .prepare(
          "UPDATE messages SET native_turn_id = 'turn', checkpoint_sid = 'session', checkpoint_engine = 'claude' WHERE id = ?"
        )
        .run(reply.id)
      repository.archiveTaskThread(archivedThread.id, 6000)

      // Branch from archived thread creates an active thread without mutating source (AC-07).
      const branched = await repository.branchThread(archivedThread.id, reply.id)
      expect(branched).not.toBeNull()
      expect(branched?.status).toBe('idle')
      expect(branched?.archivedAt).toBeNull()
      expect(isThreadArchived(repository.getThreadById(archivedThread.id))).toBe(true)

      // Project archive & restore must never alter child threads' archive states (AC-11d).
      database.db
        .prepare('UPDATE projects SET archived_at = ? WHERE id = ?')
        .run(Date.now(), project.id)
      database.db.prepare('UPDATE projects SET archived_at = NULL WHERE id = ?').run(project.id)

      const children = repository.listProjectThreads(project.id)
      const activeAfter = children.find((t) => t.id === activeThread.id)!
      const archivedAfter = children.find((t) => t.id === archivedThread.id)!
      expect(activeAfter.status).toBe('idle')
      expect(activeAfter.archivedAt).toBeNull()
      expect(archivedAfter.status).toBe('archived')
      expect(archivedAfter.archivedAt).toBe(6000)
    } finally {
      database.close()
    }
  })
})
