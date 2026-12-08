import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateAgentInputSchema } from '@cowoo/shared'
import { migratePiHistory } from '../db/pi-history.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { hasUserMessagesInThread } from '../db/thread-title.js'
import { AgentMemoryStore } from '../memory/agent-memory-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  saveAgentSessionHandle
} from './thread-message-store.js'
import {
  fileWorkspace,
  listWorkspaceDirectory,
  previewFile
} from '../workspace/workspace-file-browser.js'
import { buildThreadTurnInput } from './thread-turn-input.js'
import {
  ClaudeSdkAdapter,
  CodexAppServerAdapter,
  createEngineAdapters,
  type AgentTurnInput
} from '@cowoo/agent-engine'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { ThreadTurnRunner, type ThreadTurnRunnerDeps } from './thread-turn-runner.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupHarness() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-turn-input-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const db = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(db.db, paths)
  const memoryStore = new AgentMemoryStore(paths)
  const project = repository.createProject({
    name: 'Demo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const agentA = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'FE',
      engine: 'claude'
    })
  )
  const agentB = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'BE',
      engine: 'codex'
    })
  )
  const deps: ThreadTurnRunnerDeps = {
    db: db.db,
    paths,
    repository,
    memoryStore,
    getDaemonUrl: () => 'http://127.0.0.1:4319',
    daemonToken: 'test-token',
    broadcast: () => {}
  }
  return { db, repository, project, agentA, agentB, deps }
}

describe('buildThreadTurnInput thread title prompt', () => {
  it('appends set_thread_title instruction only for the first triggered agent on the opening message', async () => {
    const { db, repository, project, agentA, agentB, deps } = setupHarness()
    try {
      const thread = repository.createThread({
        projectId: project.id,
        workspaceMode: 'local'
      })
      expect(hasUserMessagesInThread(db.db, thread.id)).toBe(false)

      const userMsg = createUserMessage(thread.id, agentA.id, '@FE @BE inspect login flow', 100)
      insertMessageRow(db.db, userMsg)
      expect(hasUserMessagesInThread(db.db, thread.id)).toBe(true)

      const msgA = createStreamingAgentMessage(thread.id, agentA.id, 101)
      const msgB = createStreamingAgentMessage(thread.id, agentB.id, 102)
      const teammates = [agentA, agentB]
      const signal = new AbortController().signal

      const turnA = await buildThreadTurnInput(
        deps,
        {
          project,
          thread,
          teammates,
          agent: agentA,
          prompt: userMsg.content,
          appendThreadTitlePrompt: true,
          otherMentionedAgents: ['BE'],
          agentMessage: msgA
        },
        signal
      )
      expect(turnA.prompt).toContain(userMsg.content)
      expect(turnA.prompt).toContain('set_thread_title')
      expect(turnA.prompt).toContain('also addresses "BE"')
      expect(turnA.systemContext).toContain(
        'Keep absolute workspace, checkout, and repository paths out of durable memory'
      )

      const turnB = await buildThreadTurnInput(
        deps,
        {
          project,
          thread,
          teammates,
          agent: agentB,
          prompt: userMsg.content,
          appendThreadTitlePrompt: false,
          otherMentionedAgents: ['FE'],
          agentMessage: msgB
        },
        signal
      )
      expect(turnB.prompt).toContain(userMsg.content)
      expect(turnB.prompt).toContain('also addresses "FE"')
      expect(turnB.prompt).not.toContain('set_thread_title')

      const followUp = await buildThreadTurnInput(
        deps,
        {
          project,
          thread,
          teammates,
          agent: agentA,
          prompt: '@FE check tests too',
          appendThreadTitlePrompt: false,
          agentMessage: createStreamingAgentMessage(thread.id, agentA.id, 200)
        },
        signal
      )
      expect(followUp.prompt).toBe('@FE check tests too')
    } finally {
      db.close()
    }
  })

  it('does not append set_thread_title instruction for direct chat threads', async () => {
    const { db, repository, project, agentA, deps } = setupHarness()
    try {
      const directThread = repository.getOrCreateDirectThread(project.id, agentA.id)!
      const userMsg = createUserMessage(directThread.id, agentA.id, 'hello', 100)
      insertMessageRow(db.db, userMsg)

      const turn = await buildThreadTurnInput(
        deps,
        {
          project,
          thread: directThread,
          teammates: [agentA],
          agent: agentA,
          prompt: userMsg.content,
          appendThreadTitlePrompt: true,
          agentMessage: createStreamingAgentMessage(directThread.id, agentA.id, 101)
        },
        new AbortController().signal
      )
      expect(turn.prompt).toBe(userMsg.content)
      expect(turn.prompt).not.toContain('set_thread_title')
      expect(turn.systemContext).toContain(
        'Record repository-relative paths and name the repository when needed.'
      )
    } finally {
      db.close()
    }
  })
})

it('resolves tree paths from the same cwd used by private chats and task threads', async () => {
  const { db, repository, project, agentA, deps } = setupHarness()
  try {
    const thread = repository.createThread({ projectId: project.id })
    const build = (currentThread = thread) =>
      buildThreadTurnInput(
        deps,
        {
          thread: currentThread,
          project: repository.getProjectById(project.id)!,
          agent: agentA,
          teammates: [agentA],
          prompt: 'inspect',
          agentMessage: createStreamingAgentMessage(thread.id, agentA.id, 1)
        },
        new AbortController().signal
      )
    const expectSameFile = async (currentThread: typeof thread, mount: string, target: string) => {
      const currentProject = repository.getProjectById(currentThread.projectId)!
      const workspace = fileWorkspace(deps.paths, currentProject, currentThread)
      const entry = (await listWorkspaceDirectory(workspace, mount)).find(
        (item) => item.name === 'example.txt'
      )
      expect(entry?.path).toBe(`${mount}/example.txt`)
      if (!entry) throw new Error('Expected the file to be listed')
      expect(await previewFile(workspace, entry.path)).toMatchObject({
        workspacePath: entry.path,
        content: target
      })
      expect(realpathSync(join((await build(currentThread)).cwd, entry.path))).toBe(
        realpathSync(join(target, 'example.txt'))
      )
    }
    const empty = await build()
    expect(empty.systemContext).toContain('No directories are mounted')
    const first = mkdtempSync(join(deps.paths.rootDir, 'first-'))
    const second = mkdtempSync(join(deps.paths.rootDir, 'second-'))
    mkdirSync(join(first, '.git'), { recursive: true })
    mkdirSync(join(second, '.git'), { recursive: true })
    writeFileSync(join(first, 'example.txt'), first)
    writeFileSync(join(second, 'example.txt'), second)
    const local = repository.updateProject(project.id, { repoPaths: [first] })!
    const direct = repository.getOrCreateDirectThread(project.id, agentA.id)!
    rmSync(empty.cwd, { recursive: true })
    expect((await build()).cwd).toBe(empty.cwd)
    await expectSameFile(thread, local.repos[0]!.name, first)
    await expectSameFile(direct, local.repos[0]!.name, first)
    repository.updateProject(project.id, {
      repoPaths: [first, second],
      defaultWorkspaceMode: 'worktree'
    })
    const multi = await build()
    expect(multi.workspaceMountPaths).toEqual([first, second])
    expect(multi.cwd).toBe(empty.cwd)
    for (const mount of repository.getProjectById(project.id)!.repos) {
      expect(multi.systemContext).toContain(`./${mount.name}/ -> ${mount.path}`)
      await expectSameFile(direct, mount.name, mount.path)
    }
    const isolated = await build({ ...thread, workspaceMode: 'worktree', worktrees: [] })
    expect(isolated.systemContext).not.toContain(first)
    expect(isolated.workspaceMountPaths).toEqual([])
    expect(isolated.cwd).not.toBe(multi.cwd)
    expect(existsSync(isolated.cwd)).toBe(true)
    const path = join(isolated.cwd, 'api')
    mkdirSync(path)
    writeFileSync(join(path, 'example.txt'), path)
    const worktreeThread = {
      ...thread,
      workspaceMode: 'worktree' as const,
      worktrees: [{ repoName: 'api', branch: 'feature', path }]
    }
    expect(await build(worktreeThread)).toMatchObject({
      cwd: isolated.cwd,
      workspaceMountPaths: [path]
    })
    await expectSameFile(worktreeThread, 'api', path)
    const uiWorktree = join(isolated.cwd, 'ui')
    mkdirSync(uiWorktree)
    writeFileSync(join(uiWorktree, 'example.txt'), uiWorktree)
    const multiWorktree = {
      ...worktreeThread,
      worktrees: [
        ...worktreeThread.worktrees,
        { repoName: 'ui', branch: 'feature', path: uiWorktree }
      ]
    }
    await expectSameFile(multiWorktree, 'api', path)
    await expectSameFile(multiWorktree, 'ui', uiWorktree)
    expect(
      await listWorkspaceDirectory(
        fileWorkspace(deps.paths, repository.getProjectById(project.id)!, multiWorktree),
        ''
      )
    ).toMatchObject([{ path: 'api' }, { path: 'ui' }])
    repository.updateProject(project.id, {
      repoPaths: [second],
      defaultWorkspaceMode: 'local'
    })
    expect((await build()).cwd).toBe(empty.cwd)
  } finally {
    db.close()
  }
})

async function* waitForStop({ signal }: AgentTurnInput) {
  yield { type: 'message_delta' as const, text: 'Working' }
  if (!signal.aborted)
    await new Promise<void>((resolve) =>
      signal.addEventListener('abort', () => resolve(), { once: true })
    )
}

it('stops only the selected message and keeps queued work and other agents intact', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id })
  const first = vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(waitForStop)
  const second = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(waitForStop)
  const send = (id: string) =>
    runner.sendUserMessage({ threadId: thread.id, targetAgentId: id, content: 'Review' })
  try {
    const a = send(agentA.id).agentMessage!
    const b = send(agentB.id).agentMessage!
    const { queuedItems } = send(agentB.id)
    expect(runner.abortTurn('other', a.id)).toBe(false)
    expect(runner.abortTurn(thread.id, a.id)).toBe(true)
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).find((m) => m.id === a.id)?.status).toBe(
        'aborted'
      )
    )
    const next = send(agentA.id).agentMessage!
    expect(runner.abortTurn(thread.id, a.id)).toBe(false)
    expect(
      runner
        .listThreadMessages(thread.id)
        .filter((m) => m.status === 'streaming')
        .map((m) => m.id)
    ).toEqual(expect.arrayContaining([b.id, next.id]))
    expect(runner.listThreadQueue(thread.id).map((item) => item.id)).toEqual(
      queuedItems.map((item) => item.id)
    )
  } finally {
    runner.abortThread(thread.id)
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).some((m) => m.status === 'streaming')).toBe(false)
    )
    first.mockRestore()
    second.mockRestore()
    db.close()
  }
})

it('persists permissions per agent and clears the override on an engine change', async () => {
  const { repository, agentA, agentB, db } = setupHarness()
  try {
    repository.updateAgentConfig(agentA.id, { permissionMode: 'full-access' })
    expect(repository.getAgentById(agentA.id)?.permissionMode).toBe('full-access')
    expect(repository.getAgentById(agentB.id)?.permissionMode).toBeUndefined()
    expect(() =>
      repository.updateAgentConfig(agentB.id, { permissionMode: 'accept-edits' })
    ).toThrow()
    expect(
      repository.updateAgentConfig(agentA.id, { engine: 'cursor' })?.permissionMode
    ).toBeUndefined()
  } finally {
    db.close()
  }
})

it('retries a persisted Codex resume failure on the original reply and session exactly once', async () => {
  const { db, repository, project, agentB, deps } = setupHarness()
  const adapter = vi.spyOn(CodexAppServerAdapter.prototype, 'runTurn')
  try {
    const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
    saveAgentSessionHandle(db.db, thread.id, agentB, 'original')
    adapter
      .mockImplementationOnce(async function* () {
        yield { type: 'error', message: 'active writer', resumeFailure: 'busy' }
      })
      .mockImplementationOnce(async function* (input) {
        expect(input.resumeHandle?.nativeSessionId).toBe('original')
        expect(input.prompt).toContain('continue')
        yield { type: 'message_delta', text: 'resumed' }
        yield { type: 'turn_complete' }
      })
    const runner = new ThreadTurnRunner(deps)
    const { agentMessage } = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: 'continue'
    })
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).at(-1)?.resumeFailure).toBe('busy')
    )
    const restarted = new ThreadTurnRunner(deps)
    restarted.retryResume(thread.id, agentMessage!.id)
    expect(() => restarted.retryResume(thread.id, agentMessage!.id)).toThrow()
    await vi.waitFor(() =>
      expect(restarted.listThreadMessages(thread.id)).toMatchObject([
        { senderType: 'user' },
        { id: agentMessage!.id, content: 'resumed', status: 'done' }
      ])
    )
  } finally {
    adapter.mockRestore()
    db.close()
  }
})

it('guides agents to name worktrees on demand for unmounted repositories in the current thread', async () => {
  const { db, repository, project, agentA, deps } = setupHarness()
  try {
    const repoGit = join(deps.paths.rootDir, 'backend')
    const frontend = join(deps.paths.rootDir, 'frontend')
    mkdirSync(join(repoGit, '.git'), { recursive: true })
    mkdirSync(join(frontend, '.git'), { recursive: true })
    const manager = repository.listProjectAgents(project.id).find((a) => a.scope === 'builtin')!
    const updated = repository.updateProject(project.id, {
      repoPaths: [repoGit, frontend],
      defaultWorkspaceMode: 'worktree'
    })!
    const taskThread = repository.createThread({ projectId: project.id })
    const directThread = repository.getOrCreateDirectThread(project.id, manager.id)!
    const workerDirect = repository.getOrCreateDirectThread(project.id, agentA.id)!
    const build = (agent: typeof manager, thread: typeof taskThread, proj = updated) =>
      buildThreadTurnInput(
        deps,
        {
          thread,
          project: proj,
          agent,
          teammates: [manager, agentA],
          prompt: 'implement feature',
          agentMessage: createStreamingAgentMessage(thread.id, agent.id, 1)
        },
        new AbortController().signal
      )

    const leadTask = (await build(manager, taskThread)).systemContext
    expect(leadTask).toContain('Workspace Isolation (Worktree Mode)')
    expect(leadTask).toContain('Git repositories available to mount: backend, frontend.')
    expect(leadTask).toContain('Choose a short branch_name describing the actual work.')

    // Worker directly @-mentioned in an unprovisioned worktree task thread also receives worktree guidance.
    const workerTask = (await build(agentA, taskThread)).systemContext
    expect(workerTask).toContain('Workspace Isolation (Worktree Mode)')
    expect(workerTask).toContain('setup_thread_worktree')

    const partiallyProvisioned = (
      await build(agentA, {
        ...taskThread,
        worktrees: [
          { repoName: 'backend', branch: 'cowoo/test', path: join(deps.paths.rootDir, 'wt') }
        ]
      })
    ).systemContext
    expect(partiallyProvisioned).toContain('Git repositories available to mount: frontend.')
    expect(partiallyProvisioned).toContain(
      'Use separate calls when repositories need different names.'
    )

    // Direct chats use the local project workspace even when the project defaults to Worktree.
    const leadDirectTurn = await build(manager, directThread)
    const workerDirectTurn = await build(agentA, workerDirect)
    const expectedWorkspace0 = join(deps.paths.projectsDir, project.id, 'workspace-0')
    expect(leadDirectTurn.cwd).toBe(expectedWorkspace0)
    expect(workerDirectTurn.cwd).toBe(expectedWorkspace0)
    expect(leadDirectTurn.systemContext).not.toContain('Workspace Isolation (Worktree Mode)')
    expect(leadDirectTurn.systemContext).toContain('./backend/ ->')

    const localProj = repository.updateProject(project.id, {
      repoPaths: [repoGit],
      defaultWorkspaceMode: 'local'
    })!
    expect((await build(manager, taskThread, localProj)).systemContext).toContain(
      'Workspace Isolation (Worktree Mode)'
    )
    expect(
      (await build(manager, { ...taskThread, workspaceMode: 'local' })).systemContext
    ).not.toContain('Workspace Isolation (Worktree Mode)')
  } finally {
    db.close()
  }
})

it('requires consent before starting a native turn for a thread with a legacy Pi session', async () => {
  const { db, repository, project, deps } = setupHarness()
  const runner = new ThreadTurnRunner({ ...deps, turnMcpCredentials: new TurnMcpCredentials() })
  const adapter = createEngineAdapters()['pi-rpc']
  const run = vi
    .spyOn(Object.getPrototypeOf(adapter) as typeof adapter, 'runTurn')
    .mockImplementation(async function* () {
      yield { type: 'session_init', nativeSessionId: 'new-rpc-handle' }
      yield { type: 'turn_complete' }
    })

  try {
    const agent = repository.createAgent(
      CreateAgentInputSchema.parse({
        scope: 'project',
        projectId: project.id,
        name: 'Pi',
        engine: 'pi'
      })
    )
    const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
    db.db
      .prepare(
        'INSERT INTO legacy_pi_sessions (thread_id, agent_id, native_session_id) VALUES (?, ?, ?)'
      )
      .run(thread.id, agent.id, 'old-acp-handle')

    insertMessageRow(
      db.db,
      createUserMessage(thread.id, agent.id, 'Remember the legacy conversation', 100)
    )
    db.db.exec('DROP TABLE pi_history_anchors; DELETE FROM schema_migrations WHERE version = 21')
    migratePiHistory(db.db)

    const send = () =>
      runner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: agent.id,
        content: '@Pi Continue'
      })
    const first = send().agentMessage!
    await vi.waitFor(() => expect(runner.listThreadInteractions(thread.id)).toHaveLength(1))
    const denied = runner.listThreadInteractions(thread.id)[0]!
    expect(denied).toMatchObject({ kind: 'approval', action: 'start_pi_rpc_session' })
    expect(run).not.toHaveBeenCalled()
    await runner.respondToInteraction(denied.requestId, { kind: 'approval', decision: 'deny' })
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).find(({ id }) => id === first.id)?.status).toBe(
        'error'
      )
    )
    expect(run).not.toHaveBeenCalled()

    const second = send().agentMessage!
    await vi.waitFor(() => expect(runner.listThreadInteractions(thread.id)).toHaveLength(1))
    const approved = runner.listThreadInteractions(thread.id)[0]!
    await runner.respondToInteraction(approved.requestId, {
      kind: 'approval',
      decision: 'allow_once'
    })
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).find(({ id }) => id === second.id)?.status).toBe(
        'done'
      )
    )
    expect(run).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ resumeHandle: undefined })
    )
    expect(run.mock.calls[0]?.[0].prompt).toContain('Remember the legacy conversation')
    expect(run.mock.calls[0]?.[0].permissionMode).toBe('ask')
    expect(db.db.prepare('SELECT * FROM pi_history_anchors').all()).toEqual([])
    expect(run.mock.calls[0]?.[0].mcpServers?.[0]?.env.COWOO_DAEMON_TOKEN).not.toBe(
      deps.daemonToken
    )
    expect(db.db.prepare('SELECT native_session_id FROM legacy_pi_sessions').get()).toEqual({
      native_session_id: 'old-acp-handle'
    })
    expect(db.db.prepare('SELECT native_session_id FROM thread_agent_sessions').get()).toEqual({
      native_session_id: 'new-rpc-handle'
    })
  } finally {
    await runner.stop()
    run.mockRestore()
    db.close()
  }
})
