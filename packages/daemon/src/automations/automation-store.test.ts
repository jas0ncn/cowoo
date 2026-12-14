import { describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AutomationStore } from './automation-store.js'

describe('AutomationStore', () => {
  it('supports CRUD, due queries, and run lifecycle', () => {
    const db = new CowooDatabase(':memory:')
    try {
      const repository = new ProjectRepository(db.db, resolveCowooPaths())
      db.db.exec(`
        INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
        VALUES ('project', 'Demo', '[]', 'local', 1, 1), ('other', 'Another project', '[]', 'local', 1, 1);
        INSERT INTO agents (id, scope, project_id, name, engine, transport, created_at, updated_at)
        VALUES ('agent', 'project', 'project', 'Agent', 'codex', 'codex-app-server', 1, 1);
        INSERT INTO threads (id, project_id, title, workspace_mode, worktrees_json, status, created_at, updated_at)
        VALUES ('thread', 'project', 'Ops', 'local', '[]', 'idle', 1, 1);
      `)
      const store = new AutomationStore(db.db, repository)
      const base = new Date(2026, 11, 3, 9, 0, 0).getTime()

      const input = {
        name: 'Daily Summary',
        prompt: 'Summarize recent commits',
        projectId: 'project',
        agentId: 'agent',
        schedule: '*/15 * * * *',
        runContext: 'new_thread'
      }
      expect(() => store.create({ ...input, projectId: 'other' }, base)).toThrow('active member')
      const created = store.create(input, base)
      expect(created.agentId).toBe('agent')
      expect(() => store.update(created.id, { projectId: 'other' }, base)).toThrow('active member')

      expect(created.enabled).toBe(true)
      expect(created.runContext).toBe('new_thread')
      expect(created.threadId).toBeNull()
      expect(() =>
        store.create({ ...input, name: 'Fixed', runContext: 'fixed_thread' }, base)
      ).toThrow('Select a thread')
      const fixed = store.create(
        {
          ...input,
          name: 'Fixed',
          runContext: 'fixed_thread',
          threadId: 'thread'
        },
        base
      )
      expect(fixed.threadId).toBe('thread')
      db.db.prepare("UPDATE threads SET status = 'archived' WHERE id = 'thread'").run()
      expect(() => store.update(fixed.id, { enabled: true }, base)).toThrow('archived')
      expect(store.update(fixed.id, { enabled: false }, base)).toMatchObject({
        enabled: false,
        nextRunAt: null,
        runContext: 'fixed_thread',
        threadId: 'thread'
      })
      expect(store.delete(fixed.id)).toBe(true)
      expect(created.nextRunAt).toBe(new Date(2026, 11, 3, 9, 15, 0).getTime())
      expect(store.list()).toHaveLength(1)
      expect(store.listDue(base + 10 * 60_000)).toHaveLength(0)
      expect(store.listDue(base + 15 * 60_000)).toHaveLength(1)

      const { run } = store.startRun(created.id, base + 15 * 60_000)
      expect(run.status).toBe('running')

      const finished = store.finishRun(
        run.id,
        created.id,
        { status: 'done', output: 'All checks passed.' },
        base + 16 * 60_000
      )
      expect(finished.run.status).toBe('done')
      expect(finished.automation.lastRunStatus).toBe('done')
      expect(finished.automation.lastRunSummary).toBe('All checks passed.')
      expect(store.listRuns(created.id)).toHaveLength(1)

      const paused = store.update(created.id, { enabled: false }, base + 20 * 60_000)
      expect(paused?.enabled).toBe(false)
      expect(paused?.nextRunAt).toBeNull()

      expect(store.delete(created.id)).toBe(true)
      expect(store.list()).toHaveLength(0)
    } finally {
      db.close()
    }
  })

  it('validates hidden targets and ownership changes for paused fixed automations', () => {
    const db = new CowooDatabase(':memory:')
    try {
      db.db.exec(`
        INSERT INTO projects (id, name, repos_json, created_at, updated_at)
        VALUES ('project', 'Project', '[]', 1, 1), ('other', 'Other', '[]', 1, 1);
        INSERT INTO agents (id, scope, project_id, name, engine, transport, created_at, updated_at)
        VALUES ('agent', 'project', 'project', 'Agent', 'codex', 'codex-app-server', 1, 1),
               ('replacement', 'global', NULL, 'Replacement', 'codex', 'codex-app-server', 1, 1);
        INSERT INTO project_global_agents (project_id, agent_id, added_at)
        VALUES ('project', 'replacement', 1), ('other', 'replacement', 1);
        INSERT INTO threads (id, project_id, title, direct_agent_id, hidden, created_at, updated_at)
        VALUES ('direct', 'project', 'Direct', 'agent', 0, 1, 1),
               ('hidden', 'project', 'Hidden', NULL, 1, 1, 1),
               ('task', 'project', 'Task', NULL, 0, 1, 1);
      `)
      const store = new AutomationStore(db.db, new ProjectRepository(db.db, resolveCowooPaths()))
      const input = {
        projectId: 'project',
        agentId: 'agent',
        name: 'Follow-up',
        prompt: 'Check for updates.',
        schedule: '@hourly',
        runContext: 'fixed_thread',
        enabled: false
      }
      expect(() => store.create({ ...input, threadId: 'hidden' })).toThrow('Hidden threads')
      expect(store.list()).toEqual([])
      const direct = store.create({ ...input, threadId: 'direct' })
      expect(() => store.update(direct.id, { threadId: 'hidden' })).toThrow('Hidden threads')
      expect(() => store.update(direct.id, { agentId: 'replacement' })).toThrow(
        "this agent's direct chat"
      )
      expect(store.get(direct.id)).toEqual(direct)

      const task = store.create({ ...input, agentId: 'replacement', threadId: 'task' })
      expect(() => store.update(task.id, { projectId: 'other' })).toThrow('active thread')
      expect(store.get(task.id)).toEqual(task)
      db.db.prepare("UPDATE threads SET hidden = 1 WHERE id = 'task'").run()
      expect(() => store.resolveFixedThread(task)).toThrow('Hidden threads')
    } finally {
      db.close()
    }
  })
})
