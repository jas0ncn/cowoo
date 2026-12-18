import { readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createManagedAgents } from '../agents/project-agent-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import {
  executeCowooMcpTool,
  listCowooMcpToolsForCaller,
  type CowooMcpCallerContext
} from './cowoo-mcp-tool-executor.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-mcp-test-'))
  const repoDir = join(root, 'demo-repo')
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  tempDirs.push(root)

  const cowooDb = new CowooDatabase(paths.dbFile)
  // Create a real folder for workspace symlink provisioning.
  mkdtempSync(join(root, 'keep-'))
  rmSync(repoDir, { recursive: true, force: true })
  const realRepo = mkdtempSync(join(root, 'repo-'))
  const repo = new ProjectRepository(cowooDb.db, paths)
  const project = repo.createProject({
    name: 'Demo',
    repoPaths: [realRepo],
    defaultWorkspaceMode: 'local'
  })
  const fe = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'FE',
    engine: 'claude',
    model: null,
    config: {}
  })
  const be = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'BE',
    engine: 'codex',
    model: null,
    config: {}
  })
  const builtin = repo.listProjectAgents(project.id).find((a) => a.scope === 'builtin')!
  const thread = repo.createThread({ projectId: project.id, title: 'T1' })
  const msgId = 'msg-source-1'
  cowooDb.db
    .prepare(
      "INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, created_at) VALUES (?, ?, 'agent', ?, 'working', ?)"
    )
    .run(msgId, thread.id, fe.id, Date.now())

  const memoryStore = new AgentMemoryStore(paths)
  const feCaller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: thread.id,
    agentId: fe.id,
    sourceMessageId: msgId
  }
  const builtinCaller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: thread.id,
    agentId: builtin.id,
    sourceMessageId: msgId
  }
  return {
    cowooDb,
    paths,
    repo,
    memoryStore,
    project,
    fe,
    be,
    builtin,
    thread,
    feCaller,
    builtinCaller
  }
}

describe('Cowoo MCP tool executor', () => {
  it.each([
    { schema: 'pre-v27', removeVersion: true, removeOrigin: true },
    { schema: 'v27 recorded without its schema', removeVersion: false, removeOrigin: true },
    {
      schema: 'v27 recorded with only the origin column',
      removeVersion: false,
      removeOrigin: false
    }
  ])('creates a thread and deduplicates retries after upgrading $schema', async (fixture) => {
    const { cowooDb, paths, memoryStore, thread, feCaller } = createFixture()
    const triggerId = 'create-request'
    try {
      cowooDb.db.exec('DROP TABLE agent_thread_creations')
      if (fixture.removeOrigin)
        cowooDb.db.exec('ALTER TABLE messages DROP COLUMN thread_origin_json')
      if (fixture.removeVersion) cowooDb.db.exec('DELETE FROM schema_migrations WHERE version = 27')
      cowooDb.db
        .prepare(`INSERT INTO messages (id, thread_id, sender_type, content, created_at)
          VALUES (?, ?, 'user', 'Create a thread for the API review.', 1)`)
        .run(triggerId, thread.id)
      cowooDb.db
        .prepare("UPDATE messages SET turn_anchor = 1, status = 'streaming' WHERE id = ?")
        .run(feCaller.sourceMessageId)
    } finally {
      cowooDb.close()
    }

    const create = async () => {
      const migrated = new CowooDatabase(paths.dbFile)
      try {
        const repository = new ProjectRepository(migrated.db, paths)
        const result = await executeCowooMcpTool(
          { db: migrated.db, repository, memoryStore, getActiveTurnTrigger: () => triggerId },
          feCaller,
          COWOO_MCP_TOOL_NAMES.createThread,
          { title: 'API review', opening_messages: ['Review context.'] },
          'create-1'
        )
        expect(result.isError, result.content[0]?.text).not.toBe(true)
        const { thread_id: createdId } = JSON.parse(result.content[0]!.text) as {
          thread_id: string
        }
        const notice = migrated.db
          .prepare(
            "SELECT thread_origin_json FROM messages WHERE thread_id = ? AND sender_type = 'system'"
          )
          .get(createdId)
        expect(JSON.parse(String(notice?.thread_origin_json))).toMatchObject({
          sourceThreadId: thread.id,
          sourceMessageId: triggerId
        })
        expect(
          repository
            .listProjectThreads(feCaller.projectId)
            .filter(({ title }) => title === 'API review')
        ).toHaveLength(1)
        return result
      } finally {
        migrated.close()
      }
    }

    const created = await create()
    expect(await create()).toEqual(created)
  })

  it('updates identity + roster summary and sandboxes memories per agent', async () => {
    const { cowooDb, memoryStore, fe, be, feCaller } = createFixture()
    try {
      const idRes = await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore },
        feCaller,
        COWOO_MCP_TOOL_NAMES.updateIdentity,
        {
          scope_summary: 'Owns React frontend and UI components',
          identity_md: '# FE Agent\nOwns frontend.'
        }
      )
      expect(idRes.isError).toBe(false)
      expect(await memoryStore.readIdentity(fe)).toContain('FE Agent')
      const updated = cowooDb.db
        .prepare('SELECT scope_summary FROM agents WHERE id = ?')
        .get(fe.id) as { scope_summary: string }
      expect(updated.scope_summary).toBe('Owns React frontend and UI components')

      await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore },
        feCaller,
        COWOO_MCP_TOOL_NAMES.writeMemory,
        { topic: 'index', content: '# Index\n- routing' }
      )
      await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore },
        feCaller,
        COWOO_MCP_TOOL_NAMES.writeMemory,
        { topic: 'routing', content: 'Uses TanStack Router' }
      )

      expect(await memoryStore.readMemoryIndex(fe)).toContain('routing')
      expect(await memoryStore.readTopicMemory(be, 'routing')).toBeNull()

      const escapeRes = await executeCowooMcpTool(
        { db: cowooDb.db, memoryStore },
        feCaller,
        COWOO_MCP_TOOL_NAMES.writeMemory,
        { topic: '../be/routing', content: 'pwned' }
      )
      expect(escapeRes.isError).toBe(true)
    } finally {
      cowooDb.close()
    }
  })

  it('queues one handoff for retries and consecutive identical calls, then delivers new work', async () => {
    const { cowooDb, memoryStore, fe, be, feCaller, builtinCaller } = createFixture()
    try {
      cowooDb.db
        .prepare("UPDATE messages SET turn_anchor = 1, status = 'streaming' WHERE id = ?")
        .run(feCaller.sourceMessageId)
      const queued: string[] = []
      const deps = {
        db: cowooDb.db,
        memoryStore,
        onHandoffQueued: (h: { id: string }) => queued.push(h.id)
      }
      const publish = (text: string, id: string) =>
        executeCowooMcpTool(deps, feCaller, COWOO_MCP_TOOL_NAMES.sendMessage, { text }, id)
      const text =
        '<mention>@BE<mention> Please implement the endpoint. <mention>@FE<mention> is a later reference.'
      const first = await publish(text, 'call-1')
      expect(first.isError).not.toBe(true)
      expect(await publish(text, 'call-1')).toEqual(first)
      expect(queued).toHaveLength(1)
      expect(await publish(text, 'call-2')).toEqual(first)
      expect(queued).toHaveLength(1)
      expect(
        cowooDb.db
          .prepare('SELECT COUNT(*) AS n FROM messages WHERE turn_id = ?')
          .get(feCaller.sourceMessageId)?.n
      ).toBe(1)

      const row = cowooDb.db
        .prepare('SELECT from_agent_id, to_agent_id, status FROM handoff_events WHERE id = ?')
        .get(queued[0]!)
      expect(row).toMatchObject({ from_agent_id: fe.id, to_agent_id: be.id, status: 'queued' })
      expect((await publish('<mention>@FE<mention> Loop', 'call-3')).isError).toBe(true)
      expect((await publish('Check with @BE', 'call-4')).isError).not.toBe(true)
      expect(queued).toHaveLength(2)
      expect(await publish(text, 'call-1')).toEqual(first)
      expect(queued).toHaveLength(2)

      // Both task-thread specialists and the coordinator can provision worktrees on demand.
      expect(
        listCowooMcpToolsForCaller(cowooDb.db, feCaller).some(
          (t) => t.name === COWOO_MCP_TOOL_NAMES.setupThreadWorktree
        )
      ).toBe(true)
      expect(
        listCowooMcpToolsForCaller(cowooDb.db, builtinCaller).some(
          (t) => t.name === COWOO_MCP_TOOL_NAMES.setupThreadWorktree
        )
      ).toBe(true)
      const setupWorktree = (args: object) =>
        executeCowooMcpTool(
          {
            db: cowooDb.db,
            memoryStore,
            onSetupThreadWorktree: ({ repos, branchName }) => [
              { repoName: repos[0]!, path: '/workspace/demo', branch: `cowoo/${branchName}` }
            ]
          },
          feCaller,
          COWOO_MCP_TOOL_NAMES.setupThreadWorktree,
          args
        )
      expect((await setupWorktree({ repos: ['demo'] })).isError).toBe(true)
      const allowed = await setupWorktree({ repos: ['demo'], branch_name: 'add-points-endpoint' })
      expect(allowed.isError).not.toBe(true)
      expect(JSON.stringify(allowed.content)).toContain('cowoo/add-points-endpoint')
    } finally {
      cowooDb.close()
    }
  })

  it('creates a project teammate only from an active coordinator turn and publishes the roster update', async () => {
    const { cowooDb, paths, repo, memoryStore, project, builtin, feCaller, builtinCaller } =
      createFixture()
    try {
      const events: unknown[] = []
      const deps = {
        db: cowooDb.db,
        paths,
        repository: repo,
        memoryStore,
        onCreateAgents: (
          manager: Parameters<typeof createManagedAgents>[4],
          definitions: Parameters<typeof createManagedAgents>[5]
        ) => {
          const created = createManagedAgents(
            cowooDb.db,
            paths,
            memoryStore,
            project.id,
            manager,
            definitions
          )
          for (const agent of created) events.push({ kind: 'agent_updated', agent })
          return created
        }
      }
      const thread = repo.getOrCreateDirectThread(project.id, builtin.id)!
      const onboarding = { ...builtinCaller, threadId: thread.id, sourceMessageId: 'onboarding' }
      const caller = { ...onboarding, sourceMessageId: 'manager-turn' }
      const args = {
        name: 'Release QA',
        scope_summary: 'Verify releases',
        identity_md: '# Release QA\nVerify releases.'
      }
      const create = (context: CowooMcpCallerContext, overrides = {}) =>
        executeCowooMcpTool(deps, context, COWOO_MCP_TOOL_NAMES.createAgent, {
          ...args,
          ...overrides
        })
      expect(listCowooMcpToolsForCaller(cowooDb.db, caller)).toContainEqual(
        expect.objectContaining({ name: 'create_agent' })
      )
      expect(listCowooMcpToolsForCaller(cowooDb.db, feCaller)).not.toContainEqual(
        expect.objectContaining({ name: 'create_agent' })
      )
      expect((await create(feCaller)).isError).toBe(true)
      expect((await create(caller)).isError).toBe(true)

      const insertTurn = cowooDb.db
        .prepare(`INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, status, created_at)
        VALUES (?, ?, 'agent', ?, 'streaming', ?)`)
      const now = Date.now()
      insertTurn.run(onboarding.sourceMessageId, thread.id, builtin.id, now)
      expect((await create(onboarding)).isError).toBe(true)
      cowooDb.db
        .prepare(`INSERT INTO messages (id, thread_id, sender_type, content, created_at)
        VALUES ('confirmation', ?, 'user', 'Create the proposed agents.', ?)`)
        .run(thread.id, now + 1)
      expect((await create(onboarding)).isError).toBe(true)
      insertTurn.run(caller.sourceMessageId, thread.id, builtin.id, now + 2)
      expect((await create({ ...caller, threadId: feCaller.threadId })).isError).toBe(true)
      expect((await create(caller, { projectId: 'another-project' })).isError).toBe(true)
      expect((await create(caller)).isError).toBe(false)
      expect((await create(caller, { name: 'release qa' })).isError).toBe(true)

      const agent = repo.listProjectAgents(project.id).find((item) => item.name === args.name)!
      expect(agent).toMatchObject({
        scope: 'project',
        engine: builtin.engine,
        scopeSummary: args.scope_summary
      })
      expect(await memoryStore.readIdentity(agent)).toBe(args.identity_md)
      expect(events).toEqual([{ kind: 'agent_updated', agent }])
      const batch = (agents: unknown[]) =>
        executeCowooMcpTool(deps, caller, 'create_agent', { agents })
      const definitions = [
        { ...args, name: 'Docs' },
        { ...args, name: 'Reviewer', engine: 'codex', model: 'custom' }
      ]
      const directory = join(paths.projectsDir, project.id, 'agents')
      const before = readdirSync(directory)
      expect((await batch([definitions[0], { ...args, name: 'docs' }])).isError).toBe(true)
      expect((await batch([])).isError).toBe(true)
      expect(readdirSync(directory)).toEqual(before)
      expect(events).toHaveLength(1)
      const result = await batch(definitions)
      expect(result.isError).toBe(false)
      expect(JSON.parse(result.content[0].text).agents).toMatchObject([
        { name: 'Docs', engine: builtin.engine },
        { name: 'Reviewer', engine: 'codex', model: 'custom' }
      ])
      expect(events).toHaveLength(3)
    } finally {
      cowooDb.close()
    }
  })
})

it('transfers create_agent within a project and allows task-thread agents to provision worktrees', async () => {
  const { repo, cowooDb, memoryStore, project, fe, builtin, builtinCaller, feCaller } =
    createFixture()
  try {
    expect(project.managerAgentId).toBe(builtin.id)
    expect(repo.updateProject(project.id, { managerAgentId: fe.id })?.managerAgentId).toBe(fe.id)
    expect(listCowooMcpToolsForCaller(cowooDb.db, feCaller).map((t) => t.name)).toContain(
      'create_agent'
    )
    expect(listCowooMcpToolsForCaller(cowooDb.db, builtinCaller).map((t) => t.name)).not.toContain(
      'create_agent'
    )
    expect(
      (
        await executeCowooMcpTool(
          { db: cowooDb.db, memoryStore },
          builtinCaller,
          'create_agent',
          {}
        )
      ).content[0]?.text
    ).toContain('Only the current project coordinator')

    // Both coordinator and specialist agents can provision worktrees in task threads.
    expect(listCowooMcpToolsForCaller(cowooDb.db, feCaller).map((t) => t.name)).toContain(
      'setup_thread_worktree'
    )
    expect(listCowooMcpToolsForCaller(cowooDb.db, builtinCaller).map((t) => t.name)).toContain(
      'setup_thread_worktree'
    )

    const directThread = repo.getOrCreateDirectThread(project.id, fe.id)!
    const directCaller = { ...feCaller, threadId: directThread.id }
    expect(listCowooMcpToolsForCaller(cowooDb.db, directCaller).map((t) => t.name)).not.toContain(
      'setup_thread_worktree'
    )
    expect(
      (
        await executeCowooMcpTool(
          { db: cowooDb.db, memoryStore },
          directCaller,
          'setup_thread_worktree',
          {
            repos: ['frontend']
          }
        )
      ).content[0]?.text
    ).toContain('direct chat')
    expect(repo.setAgentArchived(fe.id, true)).toEqual({ error: 'manager' })
    const other = repo.createProject({
      name: 'Other',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    expect(() => repo.updateProject(other.id, { managerAgentId: fe.id })).toThrow()
    expect(repo.getProjectById(project.id)?.managerAgentId).toBe(fe.id)
  } finally {
    cowooDb.close()
  }
})
