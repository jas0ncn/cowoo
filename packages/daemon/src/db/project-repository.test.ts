import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import { listThreadMessagesFromDb } from '../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { CowooDatabase } from './cowoo-database.js'
import { ProjectRepository } from './project-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('ProjectRepository', () => {
  it('reuses the direct thread for a project member and keeps relay disabled', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-direct-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(paths.dbFile)
    try {
      const repo = new ProjectRepository(db.db, paths)
      const project = repo.createProject({
        name: 'Demo',
        repoPaths: [],
        defaultWorkspaceMode: 'local'
      })
      const [agent] = repo.listProjectAgents(project.id)
      const thread = repo.getOrCreateDirectThread(project.id, agent!.id)!
      expect(thread.directAgentId).toBe(agent!.id)
      expect(repo.getOrCreateDirectThread(project.id, agent!.id)?.id).toBe(thread.id)
      expect(repo.getOrCreateDirectThread('other', agent!.id)).toBeNull()
      expect(repo.deleteTaskThread(thread.id)).toBe(false)
    } finally {
      db.close()
    }
  })

  it('creates the agent, reusable direct thread, and welcome message atomically', () => {
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, resolveCowooPaths())
      db.db.exec(
        "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1)"
      )
      const input = CreateAgentInputSchema.parse({
        scope: 'project',
        projectId: 'p',
        name: 'Frontend',
        engine: 'claude'
      })
      const welcome = 'What should I own in this project?'
      const { agent, thread } = repo.createAgentWithWelcome('p', input, welcome)

      expect(thread.workspaceMode).toBe('local')
      expect(repo.getOrCreateDirectThread('p', agent.id)?.id).toBe(thread.id)
      expect(listThreadMessagesFromDb(db.db, thread.id)).toMatchObject([
        { senderType: 'agent', senderAgentId: agent.id, content: welcome, status: 'done' }
      ])

      db.db.exec(`
        CREATE TRIGGER reject_welcome BEFORE INSERT ON messages
        BEGIN SELECT RAISE(ABORT, 'Failed to store welcome'); END;
      `)
      expect(() =>
        repo.createAgentWithWelcome('p', { ...input, name: 'Backend' }, welcome)
      ).toThrow('Failed to store welcome')
      expect(repo.listProjectAgents('p').map((item) => item.id)).toEqual([agent.id])
      expect(repo.listProjectThreads('p').map((item) => item.id)).toEqual([thread.id])
    } finally {
      db.close()
    }
  })

  it('archives agents without deleting direct history and restores them to the active roster', () => {
    const db = new CowooDatabase(':memory:')
    try {
      db.db.exec(
        "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1)"
      )
      const repo = new ProjectRepository(db.db, resolveCowooPaths())
      const { agent, thread } = repo.createAgentWithWelcome(
        'p',
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: 'p',
          name: 'Frontend',
          engine: 'claude'
        }),
        'What should I own?'
      )
      db.db.prepare("UPDATE messages SET status = 'streaming' WHERE thread_id = ?").run(thread.id)
      expect(repo.setAgentArchived(agent.id, true)).toEqual({ error: 'busy' })
      db.db.prepare("UPDATE messages SET status = 'done' WHERE thread_id = ?").run(thread.id)

      expect(repo.setAgentArchived(agent.id, true)).toMatchObject({
        agent: { archivedAt: expect.any(Number) }
      })
      expect(repo.listProjectAgents('p')).toEqual([])
      expect(repo.listProjectAgents('p', true)).toMatchObject([{ id: agent.id }])
      expect(repo.listArchivedAgents()).toMatchObject([{ id: agent.id }])
      expect(repo.getOrCreateDirectThread('p', agent.id)).toBeNull()
      expect(listThreadMessagesFromDb(db.db, thread.id)).toMatchObject([
        { senderAgentId: agent.id, content: 'What should I own?' }
      ])

      expect(repo.setAgentArchived(agent.id, false)).toMatchObject({ agent: { archivedAt: null } })
      expect(repo.listArchivedAgents()).toEqual([])
      expect(repo.listProjectAgents('p')).toMatchObject([{ id: agent.id }])
      expect(repo.getOrCreateDirectThread('p', agent.id)?.id).toBe(thread.id)
    } finally {
      db.close()
    }
  })

  it('lists the latest conversational text and distinct participating agents for task threads', () => {
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, resolveCowooPaths())
      db.db.exec(
        "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1)"
      )
      const task = repo.createThread({ projectId: 'p' })
      const other = repo.createThread({ projectId: 'p' })
      const insert = db.db.prepare(`INSERT INTO messages
        (id, thread_id, sender_type, sender_agent_id, target_agent_id, content, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      insert.run('request', task.id, 'user', null, 'builder', 'Start here', 'done', 1)
      insert.run('reply', task.id, 'agent', 'builder', null, 'Latest reply', 'done', 2)
      insert.run('blank', task.id, 'agent', 'reviewer', null, '\n\t ', 'streaming', 3)
      insert.run('system', task.id, 'system', null, null, 'System notice', 'done', 4)
      insert.run('error', task.id, 'agent', 'reviewer', null, 'Tool failed', 'error', 5)
      insert.run('other', other.id, 'user', null, 'tester', 'Another task', 'done', 6)

      expect(repo.listProjectThreads('p').find((thread) => thread.id === task.id)).toMatchObject({
        activity: {
          latestTextMessage: { id: 'reply', createdAt: 2, text: 'Latest reply' },
          participantAgentIds: ['builder', 'reviewer']
        }
      })
      const longMessage = '界'.repeat(400)
      db.db
        .prepare("UPDATE messages SET content = ?, status = 'done' WHERE id = 'blank'")
        .run(longMessage)
      const updated = repo.listProjectThreads('p').find((thread) => thread.id === task.id)
      expect(updated?.activity?.latestTextMessage?.text).toBe('界'.repeat(320))
      expect(repo.getThreadById(task.id)?.activity).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('persists pin order and cascades deletion only to the selected task history', () => {
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, resolveCowooPaths())
      db.db.exec(
        "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1)"
      )
      const task = repo.createThread({ projectId: 'p' })
      const other = repo.createThread({ projectId: 'p' })
      expect(task.pinned).toBe(false)
      repo.updateThread(task.id, { pinned: true })
      repo.updateThread(other.id, { title: 'Another task' })
      expect(repo.listProjectThreads('p')[0]).toMatchObject({ id: task.id, pinned: true })
      expect(repo.updateThread(task.id, { pinned: false })?.pinned).toBe(false)
      db.db
        .prepare(
          "INSERT INTO messages (id, thread_id, sender_type, created_at) VALUES ('m', ?, 'user', 1)"
        )
        .run(task.id)
      db.db.exec("UPDATE messages SET status = 'streaming' WHERE id = 'm'")
      expect(repo.deleteTaskThread(task.id)).toBe(false)
      db.db.exec("UPDATE messages SET status = 'done' WHERE id = 'm'")
      expect(repo.deleteTaskThread(task.id)).toBe(true)
      expect(db.db.prepare("SELECT id FROM messages WHERE id = 'm'").get()).toBeUndefined()
      expect(repo.listProjectThreads('p').map((thread) => thread.id)).toEqual([other.id])
    } finally {
      db.close()
    }
  })

  it('orders task threads by the most recent user message while pinning first', () => {
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, resolveCowooPaths())
      db.db.exec(
        "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1)"
      )
      const first = repo.createThread({ projectId: 'p' })
      const second = repo.createThread({ projectId: 'p' })

      repo.touchThreadUserMessage(first.id, 100)
      repo.touchThreadUserMessage(second.id, 200)
      expect(repo.listProjectThreads('p').map((thread) => thread.id)).toEqual([second.id, first.id])
      expect(repo.getThreadById(first.id)?.lastUserMessageAt).toBe(100)

      repo.touchThreadUserMessage(first.id, 300)
      expect(repo.listProjectThreads('p').map((thread) => thread.id)).toEqual([first.id, second.id])

      repo.updateThread(second.id, { pinned: true })
      expect(repo.listProjectThreads('p').map((thread) => thread.id)).toEqual([second.id, first.id])
    } finally {
      db.close()
    }
  })

  it('lets only the first addressed session replace a provisional title and preserves explicit titles', () => {
    const db = new CowooDatabase(':memory:')
    try {
      const repo = new ProjectRepository(db.db, resolveCowooPaths())
      db.db.exec(
        "INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at) VALUES ('p', 'Demo', '[]', 'local', 1, 1)"
      )
      const thread = repo.createThread({ projectId: 'p' })
      expect(thread.title).toBe('New Thread')
      db.db
        .prepare(`INSERT INTO messages (id, thread_id, sender_type, target_agent_id, content, created_at)
        VALUES ('m', ?, 'user', 'first', 'Fix startup', 1)`)
        .run(thread.id)
      expect(repo.applyThreadTitle(thread.id, 'Fix\nstartup', 'first')).toBeNull()
      expect(repo.getThreadById(thread.id)?.title).toBe('New Thread')
      db.db
        .prepare("UPDATE threads SET title_source = 'prompt', title = 'Fix startup' WHERE id = ?")
        .run(thread.id)
      expect(repo.applyThreadTitle(thread.id, 'Handoff', 'second')).toBeNull()
      expect(repo.applyThreadTitle(thread.id, 'Desktop startup', 'first')?.title).toBe(
        'Desktop startup'
      )
      expect(repo.applyThreadTitle(thread.id, 'Another summary', 'first')).toBeNull()
      repo.updateThread(thread.id, { title: 'General' })
      expect(repo.applyThreadTitle(thread.id, 'Later title', 'first')).toBeNull()
      expect(repo.getThreadById(thread.id)?.title).toBe('General')
    } finally {
      db.close()
    }
  })

  it('creates, fetches by id, and updates projects cleanly inside transactions', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-repo-test-'))
    tempDirs.push(root)
    const repoA = join(root, 'frontend')
    const repoB = join(root, 'backend')
    mkdirSync(join(repoA, '.git'), { recursive: true })
    mkdirSync(join(repoB, '.git'), { recursive: true })

    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(paths.dbFile)
    try {
      const repo = new ProjectRepository(db.db, paths)
      const created = repo.createProject({
        name: 'beasy',
        repoPaths: [repoA],
        defaultWorkspaceMode: 'local'
      })

      expect(repo.getProjectById(created.id)?.name).toBe('beasy')
      expect(repo.listProjectAgents(created.id).map((a) => a.name)).toEqual(['Lead'])
      expect(existsSync(join(paths.projectsDir, created.id, 'workspace-0', 'frontend'))).toBe(true)

      const updated = repo.updateProject(created.id, {
        name: 'beasy-v2',
        repoPaths: [repoA, repoB],
        defaultWorkspaceMode: 'worktree'
      })
      expect(updated?.defaultWorkspaceMode).toBe('worktree')
      expect(updated?.repos.map((r) => ({ name: r.name, isGit: r.isGit }))).toEqual([
        { name: 'frontend', isGit: true },
        { name: 'backend', isGit: true }
      ])
      expect(existsSync(join(paths.projectsDir, created.id, 'workspace-0', 'backend'))).toBe(true)
    } finally {
      db.close()
    }
  })

  it('starts direct chats in local mode even when project defaults to worktree', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-direct-mode-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const db = new CowooDatabase(paths.dbFile)
    try {
      const repo = new ProjectRepository(db.db, paths)
      const { project, thread: managerDirect } = repo.createProjectWithManager(
        { name: 'WorktreeProj', repoPaths: [], defaultWorkspaceMode: 'worktree' },
        'claude'
      )
      expect(managerDirect.workspaceMode).toBe('local')

      const taskThread = repo.createThread({ projectId: project.id })
      expect(taskThread.workspaceMode).toBe('worktree')

      const { thread: agentDirect } = repo.createAgentWithWelcome(
        project.id,
        CreateAgentInputSchema.parse({
          scope: 'project',
          projectId: project.id,
          name: 'Core',
          engine: 'claude'
        }),
        'Hello'
      )
      expect(agentDirect.workspaceMode).toBe('local')

      const nonGit = join(root, 'plain-notes')
      mkdirSync(nonGit, { recursive: true })
      const gitOne = join(root, 'git-one')
      const gitTwo = join(root, 'git-two')
      mkdirSync(join(gitOne, '.git'), { recursive: true })
      mkdirSync(join(gitTwo, '.git'), { recursive: true })

      expect(() =>
        repo.createProject({
          name: 'BadLocal',
          repoPaths: [gitOne, gitTwo],
          defaultWorkspaceMode: 'local'
        })
      ).toThrow('Local mode supports at most one linked folder.')

      expect(() =>
        repo.createProject({
          name: 'BadWorktree',
          repoPaths: [gitOne, nonGit],
          defaultWorkspaceMode: 'worktree'
        })
      ).toThrow('Worktree mode requires every linked folder to be a Git repository.')

      expect(() => repo.updateProject(project.id, { repoPaths: [gitOne, nonGit] })).toThrow(
        'Worktree mode requires every linked folder to be a Git repository.'
      )
    } finally {
      db.close()
    }
  })
})
