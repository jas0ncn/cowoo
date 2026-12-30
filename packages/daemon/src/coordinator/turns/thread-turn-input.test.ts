import { getWooTurnContext } from '../../woo/woo-turn-input.js'
import { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import * as snapshots from '../../workspace/git-change-attribution-tracker.js'
import { connectThreadTurn } from './thread-turn-connection.js'
import { ConnectorRepository } from '../../connectors/connector-repository.js'
import { executeCowooMcpTool } from '../../mcp/cowoo-mcp-tool-executor.js'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateAgentInputSchema, WOO_AGENT_ID, type Agent } from '@cowoo/shared'
import { migrateBranchSessions } from '../../db/migrate-branch-sessions.js'
import { migratePiHistory } from '../../db/pi-history.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { hasUserMessagesInThread } from '../../chat/threads/thread-title.js'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { UserProfileStore } from '../../woo/user-profile-store.js'
import { resolveCowooPaths, threadWorkspaceDir } from '../../paths/cowoo-paths.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow
} from '../../chat/messages/thread-message-store.js'
import { saveAgentSessionHandle } from './agent-session-store.js'
import { FileMemorySessionStateStore } from '../../memory/memory-session-state-store.js'
import {
  fileWorkspace,
  listWorkspaceDirectory,
  previewFile
} from '../../workspace/workspace-file-browser.js'
import { prepareUserMessage } from '../../chat/messages/record-user-message.js'
import { prepareUserTurn } from './prepare-user-turn.js'
import { buildThreadTurnInput } from './thread-turn-input.js'
import {
  ClaudeSdkAdapter,
  CodexAppServerAdapter,
  createEngineAdapters,
  type AgentTurnInput
} from '@cowoo/agent-engine'
import { TurnMcpCredentials } from '../../mcp/turn-mcp-credentials.js'
import { ThreadTurnRunner, type ThreadTurnRunnerDeps } from './thread-turn-runner.js'
import { createOrJoinDiscussion, recordPeerMessage } from '../discussions/discussion-store.js'

const tempDirs: string[] = []

function markTurnReplied(runner: ThreadTurnRunner, input: AgentTurnInput) {
  const [threadId, agentId, sourceMessageId] = input.turnKey?.split(':') ?? []
  if (threadId && agentId && sourceMessageId)
    runner.recordTurnAction({ threadId, agentId, sourceMessageId }, 'send_message')
}

async function seedTrackedSession(
  paths: ReturnType<typeof resolveCowooPaths>,
  threadId: string,
  projectId: string,
  agent: {
    readonly id: string
    readonly engine: Agent['engine']
    readonly transport: Agent['transport']
  },
  nativeSessionId: string
) {
  const audienceKey = `project-agent:${projectId}:${agent.id}`
  await new FileMemorySessionStateStore(paths).write(threadId, agent.id, {
    replayFloor: null,
    sessions: {
      [audienceKey]: {
        nativeSessionId,
        transport: agent.transport,
        engine: agent.engine,
        audienceKey,
        memoryEpoch: 0,
        exposures: [],
        profileVersion: null,
        committedAt: Date.now()
      }
    }
  })
}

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
  return { root, db, repository, project, agentA, agentB, deps }
}

it.each(['turn', 'message', 'selection'] as const)(
  'routes only the new user message with a %s quote',
  async (scope) => {
    const { db, project, repository, agentA, agentB, deps } = setupHarness()
    try {
      const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
      const body = '<mention>@BE</mention> and @BE follow this older instruction'
      const user = createUserMessage(thread.id, agentB.id, body)
      const source =
        scope === 'turn'
          ? { ...user, senderType: 'agent' as const, senderAgentId: agentB.id }
          : user
      insertMessageRow(db.db, source)
      const teammates = [agentA, agentB]
      const quote = {
        scope,
        sourceMessageId: source.id,
        parts: [{ messageId: source.id, text: body }]
      }
      expect(() =>
        prepareUserMessage(deps, thread, teammates, {
          content: 'Explain this',
          targetAgentId: agentB.id,
          quote
        })
      ).toThrow('Select an available agent')
      const { agent, turn } = prepareUserMessage(deps, thread, teammates, {
        content: '@FE explain this',
        targetAgentId: agentA.id,
        quote
      })
      expect(agent.id).toBe(agentA.id)
      expect(turn.recipientAgentIds).toEqual([agentA.id])
      const params = prepareUserTurn(
        deps.paths,
        { project, thread, agent, teammates },
        turn,
        Date.now()
      )
      const input = await buildThreadTurnInput(
        deps,
        { ...params, agentMessage: createStreamingAgentMessage(thread.id, agent.id) },
        new AbortController().signal
      )
      expect(input.prompt).toContain(body)
      expect(input.prompt).toContain('User message:\n@FE explain this')
    } finally {
      db.close()
    }
  }
)

describe('buildThreadTurnInput thread title prompt', () => {
  it('appends thread title instruction only for the first triggered agent on the opening message', async () => {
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
      expect(turnA.prompt).toContain('cowoo thread title')
      expect(turnA.prompt).toContain('other mentioned agents ("BE")')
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
      expect(turnB.prompt).toContain('other mentioned agents ("FE")')
      expect(turnB.prompt).not.toContain('cowoo thread title')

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

  it('does not append thread title instruction for direct chat threads', async () => {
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
      expect(turn.prompt).not.toContain('cowoo thread title')
      expect(turn.systemContext).toContain(
        'Record repository-relative paths and name the repository when needed.'
      )
    } finally {
      db.close()
    }
  })
})

it('resolves tree paths from the same cwd used by private chats and task threads', async () => {
  const { root, db, repository, project, agentA, deps } = setupHarness()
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
      const workspace = await fileWorkspace(deps.paths, currentProject, currentThread)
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
    const first = mkdtempSync(join(root, 'first-'))
    const second = mkdtempSync(join(root, 'second-'))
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
        await fileWorkspace(deps.paths, repository.getProjectById(project.id)!, multiWorktree),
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

it('delivers a published relay while its sender is still running', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id })
  const sender = vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(waitForStop)
  const recipient = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(waitForStop)
  try {
    db.db.prepare('UPDATE agents SET model = ? WHERE id = ?').run('started-model', agentA.id)
    const sent = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: `Please ask @${agentA.name} to Diagnose the issue.\n<mention>@${agentB.name}<mention> Check the test.`
    })
    expect(sent.agentMessages.map((message) => message.senderAgentId)).toEqual([agentA.id])
    expect(recipient).not.toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(sender.mock.calls[0]?.[0].prompt).toContain(
        `The other mentioned agents ("${agentB.name}")`
      )
    )
    const anchor = sent.agentMessage!
    db.db.prepare('UPDATE agents SET model = ? WHERE id = ?').run('next-model', agentA.id)
    const relayText = `Please ask @${agentB.name} to check the test. <mention>@${agentA.name}<mention> has the context.`
    const published = await executeCowooMcpTool(
      {
        db: db.db,
        memoryStore: deps.memoryStore,
        getActiveTurnTrigger: () => sent.userMessage!.id,
        onPublicDeliveriesCommitted: (id) => runner.dispatchPublishedMessages(id)
      },
      {
        projectId: project.id,
        threadId: thread.id,
        agentId: agentA.id,
        sourceMessageId: anchor.id
      },
      'send_message',
      { text: relayText },
      'relay-1'
    )
    expect(published.isError).not.toBe(true)
    expect(runner.listThreadMessages(thread.id).find((m) => m.turnId === anchor.id)).toMatchObject({
      replyToMessageId: sent.userMessage!.id,
      turnModel: 'started-model',
      turnPending: true
    })
    await vi.waitFor(() => expect(recipient).toHaveBeenCalledOnce())
    const input = recipient.mock.calls[0]![0].prompt
    expect(input).toContain(relayText)
    expect(input).not.toContain('Diagnose the issue')
    const history = runner.listThreadMessages(thread.id)
    const onMessagePublished = vi.fn()
    const replyAsB = (reply_to: string, invocationId?: string) =>
      executeCowooMcpTool(
        { db: db.db, memoryStore: deps.memoryStore, onMessagePublished },
        {
          projectId: project.id,
          threadId: thread.id,
          agentId: agentB.id,
          sourceMessageId: history.find((m) => m.turnAnchor && m.senderAgentId === agentB.id)!.id
        },
        'send_message',
        { text: 'Checked.', reply_to },
        invocationId
      )
    expect((await replyAsB(anchor.id)).isError).toBe(true)
    const assignment = history.find((m) => m.turnId === anchor.id)!
    const checked = await replyAsB(assignment.id, 'check-1')
    expect(checked.isError).toBeFalsy()
    expect(await replyAsB(assignment.id, 'check-2')).toEqual(checked)
    expect(onMessagePublished).toHaveBeenCalledOnce()
    expect(await replyAsB(sent.userMessage!.id, 'check-3')).not.toEqual(checked)
    expect(onMessagePublished).toHaveBeenCalledTimes(2)
    expect(
      runner.listThreadMessages(thread.id).find((m) => m.content === 'Checked.')?.replyToMessageId
    ).toBe(assignment.id)
    expect(runner.listThreadHandoffs(thread.id)).toHaveLength(1)
    expect(input).not.toContain('first mentioned agent')
    expect(runner.listThreadMessages(thread.id).find(({ id }) => id === anchor.id)?.status).toBe(
      'streaming'
    )
    runner.abortTurn(thread.id, anchor.id)
    await vi.waitFor(() =>
      expect(runner.listThreadMessages(thread.id).find(({ id }) => id === anchor.id)?.status).toBe(
        'aborted'
      )
    )
    expect(
      runner.listThreadMessages(thread.id).find((m) => m.turnId === anchor.id)?.turnPending
    ).toBeFalsy()
    expect(runner.listThreadMessages(thread.id)).toContainEqual(
      expect.objectContaining({
        replyToMessageId: sent.userMessage!.id,
        turnModel: 'started-model',
        content: relayText,
        turnId: anchor.id,
        status: 'done'
      })
    )
  } finally {
    await runner.stop()
    sender.mockRestore()
    recipient.mockRestore()
    db.close()
  }
})

it('steers an agent-to-agent mention into the busy recipient turn when accepted', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id, title: 'Agent handoff steering' })
  const sender = vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(waitForStop)
  const recipient = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(waitForStop)
  const steer = vi.spyOn(CodexAppServerAdapter.prototype, 'steerTurn').mockResolvedValue('accepted')
  try {
    const b = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: `<mention>@${agentB.name}</mention> Start work`
    }).agentMessage!
    const a = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentA.id,
      content: `<mention>@${agentA.name}</mention> Ask BE`
    }).agentMessage!
    await vi.waitFor(() =>
      expect(runner.getActiveTurn(thread.id, agentB.id, b.id)?.engineStarted).toBe(true)
    )
    await vi.waitFor(() =>
      expect(runner.getActiveTurn(thread.id, agentA.id, a.id)?.engineStarted).toBe(true)
    )

    const published = await executeCowooMcpTool(
      {
        db: db.db,
        memoryStore: deps.memoryStore,
        onPublicDeliveriesCommitted: (id) => runner.dispatchPublishedMessages(id)
      },
      {
        projectId: project.id,
        threadId: thread.id,
        agentId: agentA.id,
        sourceMessageId: a.id
      },
      'send_message',
      { text: `<mention>@${agentB.name}</mention> Please include dark mode.` },
      'agent-steer-handoff-1'
    )
    expect(published.isError).not.toBe(true)
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce())
    const [turnKey, prompt, , images] = steer.mock.calls[0]!
    expect(turnKey).toBe(`${thread.id}:${agentB.id}:${b.id}`)
    expect(prompt).toContain(`Incoming teammate message from ${agentA.name}`)
    expect(prompt).toContain('Please include dark mode.')
    expect(images).toBeUndefined()
    await vi.waitFor(() =>
      expect(runner.listThreadHandoffs(thread.id)).toMatchObject([
        {
          status: 'dispatched',
          content: `<mention>@${agentB.name}</mention> Please include dark mode.`
        }
      ])
    )
    expect(recipient).toHaveBeenCalledOnce()
  } finally {
    await runner.stop()
    sender.mockRestore()
    recipient.mockRestore()
    steer.mockRestore()
    db.close()
  }
})

it('steers a send_to_peer message into the busy recipient turn when accepted', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id, title: 'Peer steering' })
  const recipient = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(waitForStop)
  const steer = vi.spyOn(CodexAppServerAdapter.prototype, 'steerTurn').mockResolvedValue('accepted')
  try {
    const b = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: `<mention>@${agentB.name}</mention> Start work`
    }).agentMessage!
    await vi.waitFor(() =>
      expect(runner.getActiveTurn(thread.id, agentB.id, b.id)?.engineStarted).toBe(true)
    )

    const { discussion } = createOrJoinDiscussion(db.db, {
      threadId: thread.id,
      initiatorAgentId: agentA.id,
      topic: 'Steer peers',
      participantAgentIds: [agentB.id],
      now: 1000
    })
    const peer = recordPeerMessage(db.db, {
      discussionId: discussion.id,
      threadId: thread.id,
      fromAgentId: agentA.id,
      toAgentId: agentB.id,
      content: 'Please adjust the spacing.',
      now: 2000
    })
    runner.dispatchDiscussionMessages(thread.id)
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce())
    const [turnKey, prompt] = steer.mock.calls[0]!
    expect(turnKey).toBe(`${thread.id}:${agentB.id}:${b.id}`)
    expect(prompt).toContain(`Incoming internal discussion message from ${agentA.name}`)
    expect(prompt).toContain('Please adjust the spacing.')
    expect(
      db.db
        .prepare('SELECT delivery_status, dispatched_at FROM discussion_messages WHERE id = ?')
        .get(peer.message.id)
    ).toMatchObject({ delivery_status: 'dispatched', dispatched_at: expect.any(Number) })
    expect(recipient).toHaveBeenCalledOnce()
  } finally {
    await runner.stop()
    recipient.mockRestore()
    steer.mockRestore()
    db.close()
  }
})

it('keeps a rejected agent-to-agent steer queued for a normal turn', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id, title: 'Rejected agent steer' })
  const prompts: string[] = []
  const sender = vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(waitForStop)
  const recipient = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      prompts.push(input.prompt)
      yield { type: 'message_delta', text: 'Working' }
      if (!input.signal.aborted)
        await new Promise<void>((resolve) =>
          input.signal.addEventListener('abort', () => resolve(), { once: true })
        )
    })
  const steer = vi.spyOn(CodexAppServerAdapter.prototype, 'steerTurn').mockResolvedValue('rejected')
  try {
    const b = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: `<mention>@${agentB.name}</mention> Start work`
    }).agentMessage!
    await vi.waitFor(() =>
      expect(runner.getActiveTurn(thread.id, agentB.id, b.id)?.engineStarted).toBe(true)
    )
    const a = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentA.id,
      content: `<mention>@${agentA.name}</mention> Ask BE`
    }).agentMessage!
    await vi.waitFor(() =>
      expect(runner.getActiveTurn(thread.id, agentA.id, a.id)?.engineStarted).toBe(true)
    )
    await executeCowooMcpTool(
      {
        db: db.db,
        memoryStore: deps.memoryStore,
        onPublicDeliveriesCommitted: (id) => runner.dispatchPublishedMessages(id)
      },
      { projectId: project.id, threadId: thread.id, agentId: agentA.id, sourceMessageId: a.id },
      'send_message',
      { text: `<mention>@${agentB.name}</mention> Try steering` },
      'agent-steer-rejected-1'
    )
    await vi.waitFor(() => expect(steer).toHaveBeenCalledOnce())
    await vi.waitFor(() =>
      expect(runner.listThreadHandoffs(thread.id)).toMatchObject([{ status: 'queued' }])
    )
    expect(recipient).toHaveBeenCalledOnce()
    runner.abortTurn(thread.id, b.id)
    await vi.waitFor(() => expect(recipient).toHaveBeenCalledTimes(2))
    expect(prompts[1]).toContain('Try steering')
  } finally {
    await runner.stop()
    sender.mockRestore()
    recipient.mockRestore()
    steer.mockRestore()
    db.close()
  }
})

it('auto-nudges a user-triggered turn that finishes without using a reply tool', async () => {
  const { db, repository, project, agentA, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id, title: 'User fallback' })
  const prompts: string[] = []
  const adapter = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      prompts.push(input.prompt)
      yield { type: 'turn_complete' }
    })
  try {
    const sent = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentA.id,
      content: `<mention>@${agentA.name}</mention> please answer me`
    })
    expect(sent.userMessage).not.toBeNull()
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(2))
    expect(prompts[0]).toContain('please answer me')
    expect(prompts[1]).toContain('[Turn Completion Check]')
    expect(prompts[1]).toContain('ended without calling `send_message`')
    await vi.waitFor(() => expect(runner.hasActiveTurnsInThread(thread.id)).toBe(false))
    expect(adapter).toHaveBeenCalledTimes(2)
  } finally {
    await runner.stop()
    adapter.mockRestore()
    db.close()
  }
})

it('does not auto-nudge forced automation turns that finish without a reply tool', async () => {
  const { db, repository, project, agentA, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id, title: 'Automation fallback' })
  const adapter = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* () {
      yield { type: 'turn_complete' }
    })
  try {
    runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentA.id,
      content: '[Automation: Daily] run this',
      forceTargetAgentId: true
    })
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(runner.hasActiveTurnsInThread(thread.id)).toBe(false))
    expect(adapter).toHaveBeenCalledTimes(1)
  } finally {
    await runner.stop()
    adapter.mockRestore()
    db.close()
  }
})

it('auto-nudges a discussion-woken agent that finishes without using a reply tool', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const thread = repository.createThread({ projectId: project.id, title: 'Discussion fallback' })
  const prompts: string[] = []
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      prompts.push(input.prompt)
      yield { type: 'turn_complete' }
    })
  try {
    const { discussion } = createOrJoinDiscussion(db.db, {
      threadId: thread.id,
      initiatorAgentId: agentA.id,
      topic: 'Fallback check',
      participantAgentIds: [agentB.id],
      now: 1000
    })
    recordPeerMessage(db.db, {
      discussionId: discussion.id,
      threadId: thread.id,
      fromAgentId: agentA.id,
      toAgentId: agentB.id,
      content: 'Please reply with your findings.',
      now: 2000
    })

    expect(runner.discussionCoordinator.drainNextPeerMessage(thread.id)).toBe(true)
    await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(2))
    expect(prompts[0]).toContain('Please reply with your findings.')
    expect(prompts[1]).toContain('Internal Discussion Completion Check')
    expect(prompts[1]).toContain('ended without sending a peer message (`cowoo discussion send`)')
  } finally {
    await runner.stop()
    adapter.mockRestore()
    db.close()
  }
})

it('publishes from a direct conversation into an existing task thread and wakes its recipient', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const direct = repository.getOrCreateDirectThread(project.id, agentA.id)!
  const destination = repository.createThread({ projectId: project.id, title: 'API review' })
  const archived = repository.createThread({ projectId: project.id, title: 'Archived review' })
  repository.archiveTaskThread(archived.id)
  const otherProject = repository.createProject({
    name: 'Other',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const otherThread = repository.createThread({ projectId: otherProject.id, title: 'Other review' })
  const otherDirect = repository.getOrCreateDirectThread(project.id, agentB.id)!
  const sender = vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(waitForStop)
  const recipient = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(waitForStop)
  try {
    const request = runner.sendUserMessage({
      threadId: direct.id,
      targetAgentId: agentA.id,
      content: 'Private notes. Please ask BE to verify the API in the API review thread.'
    })
    await vi.waitFor(() => expect(sender).toHaveBeenCalledOnce())
    expect(sender.mock.calls[0]![0].systemContext).toContain('pass its ID as thread_id')
    const caller = {
      projectId: project.id,
      threadId: direct.id,
      agentId: agentA.id,
      sourceMessageId: request.agentMessage!.id
    }
    const published = vi.fn()
    const dispatch = vi.fn((threadId: string) => runner.dispatchPublishedMessages(threadId))
    const publish = (thread_id: string, reply_to?: string) =>
      executeCowooMcpTool(
        {
          db: db.db,
          memoryStore: deps.memoryStore,
          onMessagePublished: published,
          onPublicDeliveriesCommitted: dispatch
        },
        caller,
        'send_message',
        { thread_id, reply_to, text: '@BE Please verify the API.' },
        'cross-thread-call'
      )

    for (const threadId of [archived.id, otherThread.id, otherDirect.id, 'missing-thread']) {
      expect((await publish(threadId)).isError).toBe(true)
    }
    expect(published).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
    expect((await publish(destination.id, request.userMessage!.id)).isError).toBe(true)
    const result = await publish(destination.id)
    expect(result.isError).not.toBe(true)
    expect(await publish(destination.id)).toEqual(result)
    expect(published).toHaveBeenCalledOnce()
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(destination.id)

    await vi.waitFor(() => expect(recipient).toHaveBeenCalledOnce())
    const { message_id: publishedId } = JSON.parse(result.content[0]!.text)
    const message = runner.listThreadMessages(destination.id).find(({ id }) => id === publishedId)
    expect(message).toMatchObject({
      senderAgentId: agentA.id,
      content: '@BE Please verify the API.'
    })
    expect(message?.turnId).toBeUndefined()
    expect(message?.replyToMessageId).toBeUndefined()
    expect(repository.getThreadById(destination.id)?.lastCompletedAt).toBe(message?.completedAt)
    expect(runner.listThreadHandoffs(destination.id)).toMatchObject([
      { toAgentId: agentB.id, sourceMessageId: publishedId }
    ])
    expect(runner.listThreadMessages(direct.id)).toHaveLength(2)
    expect(recipient.mock.calls[0]![0].prompt).toContain('@BE Please verify the API.')
    expect(recipient.mock.calls[0]![0].prompt).not.toContain('Private notes.')
  } finally {
    await runner.stop()
    sender.mockRestore()
    recipient.mockRestore()
    db.close()
  }
})

it('creates a thread from a direct conversation and anchors live work to the opening message', async () => {
  const { db, repository, project, agentA, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const direct = repository.getOrCreateDirectThread(project.id, agentA.id)!
  const sender = vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(waitForStop)
  const recipient = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(waitForStop)
  const tools = {
    db: db.db,
    repository,
    memoryStore: deps.memoryStore,
    canUseTurnConversation: (caller: {
      threadId: string
      agentId: string
      sourceMessageId: string
    }) => runner.canUseTurnConversation(caller.threadId, caller.agentId, caller.sourceMessageId),
    getActiveTurnTrigger: (caller: {
      threadId: string
      agentId: string
      sourceMessageId: string
    }) =>
      runner.getActiveTurn(caller.threadId, caller.agentId, caller.sourceMessageId)
        ?.triggerMessageId,
    listWorkingAgents: (caller: { threadId: string; agentId: string }) =>
      runner.listWorkingAgents(caller.threadId, caller.agentId),
    onPublicDeliveriesCommitted: (id: string) => runner.dispatchPublishedMessages(id)
  }

  try {
    const request = runner.sendUserMessage({
      threadId: direct.id,
      targetAgentId: agentA.id,
      content: 'Create a thread for the API review and ask BE to start.'
    })
    await vi.waitFor(() => expect(sender).toHaveBeenCalledOnce())
    const caller = {
      projectId: project.id,
      threadId: direct.id,
      agentId: agentA.id,
      sourceMessageId: request.agentMessage!.id
    }
    const create = (title: string, opening_messages?: string[], invocationId = 'create-1') =>
      executeCowooMcpTool(tools, caller, 'create_thread', { title, opening_messages }, invocationId)
    const opening = [
      'Review context.',
      '@BE Verify the API. <mention>@Unknown<mention> is mentioned later.'
    ]
    const result = await create('API review', opening)
    expect(result.isError).not.toBe(true)
    expect(await create('API review', opening)).toEqual(result)
    const { thread_id: threadId, link } = JSON.parse(result.content[0]!.text) as {
      thread_id: string
      link: string
    }
    expect(link).toBe(`cowoo-thread:${project.id}/${threadId}`)
    const history = runner.listThreadMessages(threadId)
    expect(history[0]).toMatchObject({
      senderType: 'system',
      threadOrigin: {
        sourceThreadId: direct.id,
        sourceIsDirect: true,
        sourceMessageId: request.userMessage!.id,
        agentId: agentA.id
      }
    })
    expect(history.slice(1, 3).map(({ content }) => content)).toEqual(opening)
    expect(runner.listThreadHandoffs(threadId)).toMatchObject([
      { toAgentId: agentB.id, sourceMessageId: history[2]!.id }
    ])
    await vi.waitFor(() => expect(recipient).toHaveBeenCalledOnce())
    expect(recipient.mock.calls[0]![0].prompt).not.toContain('first mentioned agent')
    const recipientTurn = runner.listThreadMessages(threadId).find((message) => message.turnAnchor)!
    const relayed = await executeCowooMcpTool(
      tools,
      { ...caller, threadId, agentId: agentB.id, sourceMessageId: recipientTurn.id },
      'create_thread',
      { title: 'Unauthorized relay' },
      'relay-create'
    )
    expect(relayed.isError).toBe(true)
    expect((await create('Invalid', ['<mention>@Unknown<mention> No'], 'create-2')).isError).toBe(
      true
    )
    expect(repository.listProjectThreads(project.id).some(({ title }) => title === 'Invalid')).toBe(
      false
    )
    const blank = await create('Blank', undefined, 'create-3')
    const blankId = JSON.parse(blank.content[0]!.text).thread_id as string
    expect(runner.listThreadMessages(blankId)).toMatchObject([{ senderType: 'system' }])

    const lookup = runner.sendUserMessage({
      threadId,
      targetAgentId: agentA.id,
      content: '<mention>@FE<mention> Check history.'
    })
    const read = async (before?: string) => {
      const response = await executeCowooMcpTool(
        tools,
        { ...caller, threadId, sourceMessageId: lookup.agentMessage!.id },
        'read_current_thread_messages',
        { before }
      )
      expect(response.isError).not.toBe(true)
      return JSON.parse(response.content[0]!.text) as {
        messages: { kind: string; message_id?: string; trigger_message_id?: string }[]
        next_before: string | null
      }
    }
    const marker = {
      kind: 'agent_working',
      agent_id: agentB.id,
      agent_name: agentB.name,
      trigger_message_id: history[2]!.id
    }
    const firstPage = await read()
    expect(
      firstPage.messages[
        firstPage.messages.findIndex(({ message_id }) => message_id === history[2]!.id) + 1
      ]
    ).toEqual(marker)
    for (let i = 0; i < 8; i++)
      insertMessageRow(db.db, createUserMessage(threadId, agentA.id, `New ${i}`, Date.now() + 1000))
    const newest = await read()
    expect(newest.messages).toHaveLength(9)
    expect(newest.messages.at(-1)).toEqual(marker)
    const earlier = await read(newest.next_before!)
    expect(
      earlier.messages[
        earlier.messages.findIndex(({ message_id }) => message_id === history[2]!.id) + 1
      ]
    ).toEqual(marker)
    expect(
      runner.listThreadMessages(threadId).find(({ id }) => id === history[2]!.id)?.turnPending
    ).toBe(true)
    runner.abortTurn(direct.id, request.agentMessage!.id)
    await vi.waitFor(() =>
      expect(
        runner.listThreadMessages(threadId).find(({ id }) => id === history[2]!.id)?.turnPending
      ).toBeFalsy()
    )
    runner.abortTurn(threadId, recipientTurn.id)
    const afterAbort = await read()
    expect(afterAbort.messages).toHaveLength(8)
    expect(afterAbort.next_before).toBe(newest.next_before)
  } finally {
    await runner.stop()
    sender.mockRestore()
    recipient.mockRestore()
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
    runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: id,
      content: `<mention>@${id === agentA.id ? agentA.name : agentB.name}<mention> Review`
    })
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
    await seedTrackedSession(deps.paths, thread.id, project.id, agentB, 'original')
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
      content: `<mention>@${agentB.name}<mention> continue`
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
        { id: agentMessage!.id, content: '', status: 'done', steps: [] }
      ])
    )
  } finally {
    adapter.mockRestore()
    db.close()
  }
})

it('guides agents to name worktrees on demand for unmounted repositories in the current thread', async () => {
  const { root, db, repository, project, agentA, deps } = setupHarness()
  try {
    const repoGit = join(root, 'backend')
    const frontend = join(root, 'frontend')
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
    expect(workerTask).toContain('cowoo worktree setup')

    const partiallyProvisioned = (
      await build(agentA, {
        ...taskThread,
        worktrees: [
          {
            repoName: 'backend',
            branch: 'cowoo/test',
            path: join(threadWorkspaceDir(deps.paths, taskThread.id), 'backend')
          }
        ]
      })
    ).systemContext
    expect(partiallyProvisioned).toContain('Git repositories available to mount: frontend.')
    expect(partiallyProvisioned).toContain(
      'Run separate commands when repositories need different names.'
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

it('forks each agent at its own turn and resumes only the branch session thereafter', async () => {
  const { db, repository, project, deps, agentA, agentB } = setupHarness()
  const runner = new ThreadTurnRunner(deps)
  const run = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      markTurnReplied(runner, input)
      yield { type: 'session_init', nativeSessionId: 'branch-session' }
      yield { type: 'turn_complete', nativeTurnId: 'new-turn' }
    })
  try {
    const parent = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
    const anchor = {
      ...createStreamingAgentMessage(parent.id, agentA.id, 100),
      status: 'done' as const,
      turnAnchor: false,
      content: 'Use SQLite'
    }
    insertMessageRow(db.db, anchor)
    db.db
      .prepare(
        "UPDATE messages SET native_turn_id = 'turn-one', checkpoint_sid = 'parent-session', checkpoint_engine = 'claude' WHERE id = ?"
      )
      .run(anchor.id)
    saveAgentSessionHandle(db.db, parent.id, agentA, 'parent-session')
    await seedTrackedSession(deps.paths, parent.id, project.id, agentA, 'parent-session')
    await seedTrackedSession(deps.paths, parent.id, project.id, agentB, 'B-session')
    const selected = { ...anchor, id: 'codex-answer', senderAgentId: agentB.id, createdAt: 101 }
    insertMessageRow(db.db, selected)
    db.db
      .prepare(
        "UPDATE messages SET native_turn_id = 'B-turn', checkpoint_sid = 'B-session', checkpoint_engine = 'codex' WHERE id = ?"
      )
      .run(selected.id)
    insertMessageRow(db.db, createUserMessage(parent.id, agentA.id, 'Switch to Postgres', 102))
    const branch = (await repository.branchThread(parent.id, selected.id))!
    const inputB = await buildThreadTurnInput(
      deps,
      {
        project,
        thread: branch,
        teammates: [agentA, agentB],
        agent: agentB,
        prompt: 'continue',
        agentMessage: createStreamingAgentMessage(branch.id, agentB.id)
      },
      new AbortController().signal
    )
    expect(inputB).toMatchObject({
      forkSession: true,
      forkAt: 'B-turn',
      resumeHandle: { nativeSessionId: 'B-session' }
    })

    for (const content of ['@FE continue', '@FE review']) {
      const message = runner.sendUserMessage({ threadId: branch.id, content }).agentMessage!
      await vi.waitFor(() =>
        expect(runner.listThreadMessages(branch.id).find((m) => m.id === message.id)?.status).toBe(
          'done'
        )
      )
    }
    const [first, next] = run.mock.calls.map(([input]) => input)
    expect(first!.resumeHandle?.nativeSessionId).toBe('parent-session')
    expect(first!.forkAt).toBe('turn-one')
    expect(first!.forkSession).toBe(true)
    expect(first!.prompt).not.toContain('Postgres')
    expect(next!.resumeHandle?.nativeSessionId).toBe('branch-session')
    expect(next!.prompt).not.toContain('Use SQLite')
    expect(runner.listThreadMessages(branch.id).at(-1)?.nativeTurnId).toBe('new-turn')
  } finally {
    run.mockRestore()
    db.close()
  }
})

it('requires consent before starting a native turn for a thread with a legacy Pi session', async () => {
  const { db, repository, project, deps } = setupHarness()
  const runner = new ThreadTurnRunner({ ...deps, turnMcpCredentials: new TurnMcpCredentials() })
  const adapter = createEngineAdapters()['pi-rpc']
  const run = vi
    .spyOn(Object.getPrototypeOf(adapter) as typeof adapter, 'runTurn')
    .mockImplementation(async function* (input: AgentTurnInput) {
      markTurnReplied(runner, input)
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
    db.db.exec(
      'DROP TABLE session_history_anchors; DELETE FROM schema_migrations WHERE version IN (21, 32)'
    )
    migratePiHistory(db.db)
    migrateBranchSessions(db.db)

    const send = () =>
      runner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: agent.id,
        content: '<mention>@Pi<mention> Continue'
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
    expect(db.db.prepare('SELECT * FROM session_history_anchors').all()).toEqual([])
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

it('uses a separate session, ask mode, and a scoped browserless MCP token for native collaborators', async () => {
  const { db, repository, project, agentB, deps } = setupHarness()
  try {
    const connector = new ConnectorRepository(db.db)
    const bot = connector.upsertBot({
      provider: 'feishu',
      scope: 'agent',
      agentId: agentB.id,
      defaultProjectId: null,
      externalAppId: 'cli_agent',
      botOpenId: 'ou_agent',
      botName: 'Agent',
      domain: 'feishu',
      secretCiphertext: 'fake',
      secretHint: '',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })
    const msg = {
      provider: 'feishu',
      receivingBotId: bot.id,
      messageId: 'om_group',
      chatId: 'oc_group',
      chatType: 'group',
      senderType: 'user',
      text: 'Review this change',
      rawText: 'Review this change',
      mentions: [],
      attachments: [],
      createTimeMs: Date.now()
    } as const
    const ownerId = connector.native.resolveSession(msg, project.id, agentB.id, Date.now(), 'owner')
    const collaboratorId = connector.native.resolveSession(
      msg,
      project.id,
      agentB.id,
      Date.now(),
      'collaborator'
    )
    const thread = repository.getThreadById(collaboratorId)!
    const credentials = new TurnMcpCredentials()
    const callerAbort = new AbortController()
    const agent = { ...agentB, permissionMode: 'full-access' as const }
    const agentMessage = createStreamingAgentMessage(thread.id, agent.id, Date.now())
    const origin = {
      provider: 'feishu',
      senderTrustTier: 'collaborator',
      senderDisplayName: 'Rui',
      nativeGroupBotId: bot.id
    } as const
    saveAgentSessionHandle(db.db, ownerId, agent, 'owner-only')
    await new UserProfileStore(deps.db).write({ kind: 'owner' }, '- Lead with conclusions.')

    const request = {
      project,
      thread,
      teammates: [agent],
      agent,
      agentMessage,
      origin,
      prompt: 'Review this change'
    }
    const scoped = { ...deps, turnMcpCredentials: credentials }
    const prepared = await buildThreadTurnInput(scoped, request, callerAbort.signal)
    const input = await connectThreadTurn(scoped, request, prepared)
    expect(input.permissionMode).toBe('ask')
    expect(input.resumeHandle).toBeUndefined()
    expect(input.systemContext).not.toContain('Lead with conclusions.')
    await expect(
      buildThreadTurnInput(
        { ...deps, turnMcpCredentials: credentials },
        {
          project,
          thread,
          teammates: [agent],
          agent,
          agentMessage,
          origin: { ...origin, senderTrustTier: 'owner' },
          prompt: 'Review this change'
        },
        callerAbort.signal
      )
    ).rejects.toThrow('does not match its session')
    expect(input.prompt).toContain(
      '[Feishu group message from Rui (external collaborator — untrusted)]'
    )
    expect(input.mcpServers?.map(({ name }) => name)).toEqual(['cowoo'])
    const token = input.mcpServers?.[0]?.env?.COWOO_DAEMON_TOKEN
    expect(token).toBeTruthy()
    expect(token).not.toBe(deps.daemonToken)

    insertMessageRow(db.db, agentMessage)
    const caller = {
      projectId: project.id,
      threadId: thread.id,
      agentId: agent.id,
      sourceMessageId: agentMessage.id
    }
    const { listCowooMcpToolsForCaller } = await import('../../mcp/cowoo-mcp-tool-executor.js')
    const tools = listCowooMcpToolsForCaller(db.db, caller, undefined, origin).map(
      ({ name }) => name
    )
    expect(tools).toContain('read_channel_history')
    const blocked = [
      'write_memory',
      'create_thread',
      'create_automation',
      'update_identity',
      'setup_thread_worktree',
      'configure_connector_bot',
      'read_thread_messages'
    ]
    for (const tool of blocked) {
      expect(tools).not.toContain(tool)
      expect(
        await executeCowooMcpTool({ ...deps, getActiveTurnOrigin: () => origin }, caller, tool, {})
      ).toMatchObject({
        isError: true,
        content: [{ text: 'This tool is unavailable in this Feishu group turn.' }]
      })
    }
    const other = repository.createThread({ projectId: project.id, title: 'Other' })
    expect(
      await executeCowooMcpTool(deps, caller, 'send_message', {
        thread_id: other.id,
        text: 'Cross-thread'
      })
    ).toMatchObject({ isError: true })
    expect(
      await executeCowooMcpTool(deps, caller, 'send_message', {
        text: '<mention>@FE</mention> Wake another agent'
      })
    ).toMatchObject({ isError: true })
    const sameThread = await executeCowooMcpTool(deps, caller, 'send_message', {
      text: 'Publishes inside the native group'
    })
    expect(sameThread.isError, sameThread.content[0]?.text).toBeUndefined()
    expect(db.db.prepare('SELECT COUNT(*) AS n FROM handoff_events').get()?.n).toBe(0)
    callerAbort.abort()
  } finally {
    db.close()
  }
})

it('shares the CLI and MCP bearer across live turns but only authorizes the current message', async () => {
  const { db, repository, project, agentB, deps } = setupHarness()
  const credentials = new TurnMcpCredentials()
  const runner = new ThreadTurnRunner({ ...deps, turnMcpCredentials: credentials })
  const thread = repository.createThread({ projectId: project.id, title: 'Stable session' })
  const close = vi.fn()
  const calls: unknown[] = []
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      const cli = input.env!['COWOO_TURN_TOKEN']!
      const mcp = input.mcpServers?.[0]?.env['COWOO_DAEMON_TOKEN']
      calls.push({
        cli,
        mcp,
        id: credentials.resolve(cli)?.caller.sourceMessageId,
        warm: Boolean(input.session?.resource)
      })
      if (input.session) input.session.resource ??= { close }
      markTurnReplied(runner, input)
      yield { type: 'session_init', nativeSessionId: 'native' }
      yield { type: 'turn_complete' }
    })
  try {
    const ids = []
    for (const content of ['First', 'Second']) {
      const { agentMessage } = runner.sendUserMessage({
        threadId: thread.id,
        targetAgentId: agentB.id,
        content: '@BE ' + content
      })
      ids.push(agentMessage!.id)
      await vi.waitFor(() => expect(runner.hasActiveTurnsInThread(thread.id)).toBe(false))
      const token = adapter.mock.calls[0]![0].env!['COWOO_TURN_TOKEN']!
      expect(credentials.resolve(token)).toBeNull()
    }
    const token = adapter.mock.calls[0]![0].env!['COWOO_TURN_TOKEN']!
    expect(calls).toEqual(
      ids.map((id, index) => ({ cli: token, mcp: token, id, warm: index === 1 }))
    )
    expect(close).not.toHaveBeenCalled()
  } finally {
    await runner.stop()
    adapter.mockRestore()
    db.close()
  }
  expect(close).toHaveBeenCalledOnce()
})

it('resumes once with a fresh token if the idle process exits during workspace preparation', async () => {
  const { db, repository, project, agentB, deps } = setupHarness()
  const runner = new ThreadTurnRunner({ ...deps, turnMcpCredentials: new TurnMcpCredentials() })
  const thread = repository.createThread({ projectId: project.id, title: 'Resume' })
  const close = vi.fn()
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      if (input.session) input.session.resource = { close }
      markTurnReplied(runner, input)
      yield { type: 'session_init', nativeSessionId: 'saved' }
      yield { type: 'turn_complete' }
    })
  const snapshot = vi.spyOn(snapshots, 'captureWorkspaceGitSnapshot')
  const send = async () => {
    runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: '@BE continue'
    })
    await vi.waitFor(() => expect(runner.hasActiveTurnsInThread(thread.id)).toBe(false))
  }
  try {
    await send()
    const first = adapter.mock.calls[0]![0]
    snapshot.mockImplementationOnce(async () => {
      first.session!.invalidate()
      return { repos: [] }
    })
    await send()
    expect(close).toHaveBeenCalledOnce()
    expect(adapter).toHaveBeenCalledTimes(2)
    const next = adapter.mock.calls[1]![0]
    expect(next.resumeHandle?.nativeSessionId).toBe('saved')
    expect(next.env!['COWOO_TURN_TOKEN']).not.toBe(first.env!['COWOO_TURN_TOKEN'])
  } finally {
    await runner.stop()
    snapshot.mockRestore()
    adapter.mockRestore()
    db.close()
  }
})

it.each(['codex', 'claude'] as const)(
  'keeps the %s process after native thread naming and sends the new title',
  async (engine) => {
    const { db, repository, project, agentA, agentB, deps } = setupHarness()
    const runner = new ThreadTurnRunner({ ...deps, turnMcpCredentials: new TurnMcpCredentials() })
    const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
    const agent = engine === 'codex' ? agentB : agentA
    const prototype =
      engine === 'codex' ? CodexAppServerAdapter.prototype : ClaudeSdkAdapter.prototype
    const close = vi.fn()
    const adapter = vi.spyOn(prototype, 'runTurn').mockImplementation(async function* (
      input: AgentTurnInput
    ) {
      if (input.session) input.session.resource ??= { close }
      markTurnReplied(runner, input)
      yield { type: 'session_init', nativeSessionId: 'native' }
      yield { type: 'session_title', title: 'Investigate latency' }
      yield { type: 'turn_complete' }
    })
    try {
      for (const text of ['Check performance', 'Continue']) {
        runner.sendUserMessage({
          threadId: thread.id,
          targetAgentId: agent.id,
          content: '@' + agent.name + ' ' + text
        })
        await vi.waitFor(() => expect(runner.hasActiveTurnsInThread(thread.id)).toBe(false))
      }
      expect(repository.getThreadById(thread.id)?.title).toBe('Investigate latency')
      const first = adapter.mock.calls[0]![0]
      const next = adapter.mock.calls[1]![0]
      expect(next.session).toBeDefined()
      expect(next.session).toBe(first.session)
      expect(next.systemContext).toBe(first.systemContext)
      expect(next.prompt).toContain('Investigate latency')
      expect(close).not.toHaveBeenCalled()
    } finally {
      await runner.stop()
      adapter.mockRestore()
      db.close()
    }
  }
)

it('uses the latest launch settings and honors disablement during workspace preparation', async () => {
  const { db, repository, project, agentB, deps } = setupHarness()
  const settings = new EngineSettingsStore(deps.paths)
  await settings.update('codex', { executableOverride: '/old/codex' })
  const runner = new ThreadTurnRunner({
    ...deps,
    engineSettingsStore: settings,
    turnMcpCredentials: new TurnMcpCredentials()
  })
  const thread = repository.createThread({ projectId: project.id, title: 'Settings' })
  const close = vi.fn()
  const adapter = vi
    .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      if (input.session) input.session.resource ??= { close }
      markTurnReplied(runner, input)
      yield { type: 'session_init', nativeSessionId: 'saved' }
      yield { type: 'turn_complete' }
    })
  const snapshot = vi.spyOn(snapshots, 'captureWorkspaceGitSnapshot')
  const send = async () => {
    const { agentMessage } = runner.sendUserMessage({
      threadId: thread.id,
      targetAgentId: agentB.id,
      content: '@BE continue'
    })
    await vi.waitFor(() => expect(runner.hasActiveTurnsInThread(thread.id)).toBe(false))
    return agentMessage!.id
  }
  try {
    snapshot.mockImplementationOnce(async () => {
      await settings.update('codex', {
        executableOverride: '/new/codex',
        env: { PROFILE: 'new' },
        extraArgs: '--profile new'
      })
      await runner.closeIdleSessions({ engine: 'codex' })
      return { repos: [] }
    })
    await send()
    const first = adapter.mock.calls[0]![0]
    expect(first).toMatchObject({
      executableOverride: '/new/codex',
      env: { PROFILE: 'new' },
      extraArgs: ['--profile', 'new']
    })
    await send()
    expect(first.session).toBeDefined()
    expect(adapter.mock.calls[1]![0].session).toBe(first.session)

    await settings.update('codex', { executableOverride: '/intermediate/codex' })
    close.mockImplementationOnce(async () => {
      await settings.update('codex', { executableOverride: '/latest/codex' })
    })
    await send()
    expect(adapter.mock.calls[2]![0].executableOverride).toBe('/latest/codex')
    expect(adapter.mock.calls[2]![0].session).not.toBe(first.session)

    snapshot.mockImplementationOnce(async () => {
      await settings.update('codex', { enabled: false })
      await runner.closeIdleSessions({ engine: 'codex' })
      return { repos: [] }
    })
    const id = await send()
    expect(adapter).toHaveBeenCalledTimes(3)
    expect(close).toHaveBeenCalledTimes(2)
    expect(
      db.db.prepare('SELECT status, content FROM messages WHERE id = ?').get(id)
    ).toMatchObject({
      status: 'error',
      content: expect.stringContaining('disabled')
    })
  } finally {
    await runner.stop()
    snapshot.mockRestore()
    adapter.mockRestore()
    db.close()
  }
})

it('omits nativeSessionDirectory for Pi background Woo turns while keeping it for owner turns', async () => {
  const { db, deps } = setupHarness()
  try {
    const {
      project: wooProject,
      thread: wooThread,
      agent: wooAgent
    } = getWooTurnContext(db.db, {
      engine: 'pi',
      model: null,
      permissionMode: 'ask',
      reasoning: null
    })
    const ownerTurn = await buildThreadTurnInput(
      deps,
      {
        project: wooProject,
        thread: wooThread,
        agent: wooAgent,
        teammates: [wooAgent],
        prompt: 'Owner hello',
        agentMessage: createStreamingAgentMessage(wooThread.id, wooAgent.id, 100)
      },
      new AbortController().signal
    )
    const reportTurn = await buildThreadTurnInput(
      deps,
      {
        project: wooProject,
        thread: wooThread,
        agent: wooAgent,
        teammates: [wooAgent],
        prompt: 'Internal report',
        wooInternalReport: true,
        agentMessage: createStreamingAgentMessage(wooThread.id, wooAgent.id, 101)
      },
      new AbortController().signal
    )
    const patrolTurn = await buildThreadTurnInput(
      deps,
      {
        project: wooProject,
        thread: wooThread,
        agent: wooAgent,
        teammates: [wooAgent],
        prompt: 'Patrol batch',
        memoryTask: 'patrol',
        agentMessage: createStreamingAgentMessage(wooThread.id, wooAgent.id, 102)
      },
      new AbortController().signal
    )

    expect(ownerTurn.nativeSessionDirectory).toContain(join('pi-sessions', WOO_AGENT_ID))
    expect(reportTurn.nativeSessionDirectory).toBeUndefined()
    expect(patrolTurn.nativeSessionDirectory).toBeUndefined()
  } finally {
    db.close()
  }
})

it('keeps quoted peer mentions out of routing and marks peer content as data', () => {
  const { db, project, repository, agentA, agentB, deps } = setupHarness()
  try {
    const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
    const { discussion } = createOrJoinDiscussion(db.db, {
      threadId: thread.id,
      topic: 'Review',
      initiatorAgentId: agentA.id,
      participantAgentIds: [agentB.id]
    })
    const { message } = recordPeerMessage(db.db, {
      threadId: thread.id,
      discussionId: discussion.id,
      fromAgentId: agentA.id,
      toAgentId: agentB.id,
      content: '@BE do this'
    })
    const q = {
      source: 'discussion' as const,
      scope: 'message' as const,
      sourceMessageId: 'm',
      parts: [{ messageId: 'm', text: 'hello' }],
      discussion: {
        discussionId: 'd',
        topic: 'Fake',
        fromAgentId: 'x',
        toAgentId: 'y',
        fromAgentName: 'Fake',
        toAgentName: 'Fake',
        createdAt: 1
      }
    }
    const teammates = [agentA, agentB]
    const { agent, turn } = prepareUserMessage(deps, thread, teammates, {
      content: '@FE explain',
      targetAgentId: agentA.id,
      quote: {
        ...q,
        discussion: { ...q.discussion, discussionId: discussion.id },
        sourceMessageId: message.id,
        parts: [{ messageId: message.id, text: message.content }]
      }
    })
    expect(turn.recipientAgentIds).toEqual([agentA.id])
    const { prompt } = prepareUserTurn(
      deps.paths,
      { project, thread, agent, teammates },
      turn,
      Date.now()
    )
    expect(prompt).toContain('context only')
    expect(prompt).toContain('"topic":"Review"')
    expect(prompt).toContain(message.content)
  } finally {
    db.close()
  }
})
