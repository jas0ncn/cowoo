import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import { WOO_THREAD_ID } from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../chat/messages/thread-message-store.js'
import { reconcileStoppedTurn } from '../coordinator/turns/thread-status-reconciler.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { WooSessionService } from './woo-session.js'

const broadcast = () => undefined

it('recovers queued work, deduplicates reports, and drops a revoked source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-woo-reports-'))
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(root, 'daemon.json'))
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  const db = database.db
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  const inputs: AgentTurnInput[] = []
  let woo: WooSessionService
  const credentials = new TurnMcpCredentials()
  const newRunner = () =>
    new ThreadTurnRunner({
      db,
      paths,
      repository,
      memoryStore,
      broadcast,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'test-token',
      turnMcpCredentials: credentials,
      onWooTurnFinished: (id) => woo.turnFinished(id)
    })
  const newWoo = (runner: ThreadTurnRunner) =>
    new WooSessionService(db, paths, runner, broadcast, () => ({
      engine: 'claude',
      model: null,
      permissionMode: 'ask',
      reasoning: null
    }))
  let runner = newRunner()
  woo = newWoo(runner)
  vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
    inputs.push(input)
    if (inputs.length === 1) {
      if (!input.signal.aborted) {
        await new Promise<void>((resolve) =>
          input.signal.addEventListener('abort', () => resolve(), { once: true })
        )
      }
      return
    }
    if (input.prompt.includes('Internal asynchronous work report')) {
      expect(input.session).toBeUndefined()
      const id = credentials.resolve(input.mcpServers![0]!.env!['COWOO_DAEMON_TOKEN']!)!.caller
        .sourceMessageId
      expect(woo.isInternalResponse(id)).toBe(true)
      expect(woo.publishReportUpdate(id, 'Owner update')).toBe(
        woo.publishReportUpdate(id, 'Duplicate update')
      )
    }
    yield { type: 'message_delta', text: 'Finished' }
  })

  try {
    const { manager, project } = repository.createProjectWithManager({
      name: 'Project',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const first = woo.send({ content: 'Already started' })!
    const second = woo.send({ content: 'Pending owner request' })!
    await vi.waitFor(() => expect(inputs).toHaveLength(1))

    const reportFor = (text: string) => {
      const thread = repository.createThread({ projectId: project.id })
      const source = {
        ...createStreamingAgentMessage(thread.id, manager.id),
        content: text,
        status: 'done' as const,
        turnAnchor: false
      }
      insertMessageRow(db, source)
      return {
        id: source.id,
        requestMessageId: first.id,
        sourceThreadId: thread.id,
        sourceMessageId: source.id
      }
    }
    const report = reportFor('Current asynchronous result')
    const obsolete = reportFor('Superseded result')
    expect(woo.enqueueReport(report, manager.id)).toBe(false)
    expect(woo.registerReportSource(first.id, report.sourceThreadId, manager.id)).toBe(true)
    expect(woo.registerReportSource(first.id, obsolete.sourceThreadId, manager.id)).toBe(true)
    expect(woo.enqueueReport(report, 'other-agent')).toBe(false)
    expect(woo.enqueueReport(report, manager.id)).toBe(true)
    expect(woo.enqueueReport({ ...report, id: 'same-source-retry' }, manager.id)).toBe(false)
    expect(woo.enqueueReport(obsolete, manager.id)).toBe(true)
    woo.revokeReportSource(first.id, obsolete.sourceThreadId, manager.id)

    await runner.stop()
    runner = newRunner()
    woo = newWoo(runner)
    woo.recover()
    await vi.waitFor(
      () => {
        expect(inputs).toHaveLength(3)
        expect(woo.get().status).toBe('idle')
      },
      { timeout: 4000 }
    )
    expect(inputs[1]?.prompt).toContain(second.content)
    expect(inputs[2]?.prompt).toContain('Current asynchronous result')
    expect(inputs[2]?.prompt).not.toContain('Superseded result')
    const messages = listThreadMessagesFromDb(db, WOO_THREAD_ID)
    expect(messages.filter(({ senderType }) => senderType === 'user').map(({ id }) => id)).toEqual([
      first.id,
      second.id
    ])
    expect(messages.filter(({ content }) => content === 'Owner update')).toHaveLength(1)
    expect(messages.filter(({ turnAnchor }) => turnAnchor)).toHaveLength(1)
  } finally {
    await runner.stop()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('aborts an active Woo owner turn, reconciles orphaned turns, and retires local resident session for remote turns', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-woo-abort-'))
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(root, 'daemon.json'))
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  const db = database.db
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  const inputs: AgentTurnInput[] = []
  const closeLocal = vi.fn()
  let abortSeen = false
  let woo: WooSessionService
  const credentials = new TurnMcpCredentials()
  const runnerDeps = {
    db,
    paths,
    repository,
    memoryStore,
    broadcast,
    getDaemonUrl: () => 'http://127.0.0.1:0',
    daemonToken: 'test-token',
    turnMcpCredentials: credentials,
    onWooTurnFinished: (id: string) => woo.turnFinished(id)
  }
  const runner = new ThreadTurnRunner(runnerDeps)
  woo = new WooSessionService(db, paths, runner, broadcast, () => ({
    engine: 'claude',
    model: null,
    permissionMode: 'ask',
    reasoning: null
  }))
  vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
    inputs.push(input)
    if (inputs.length === 1) {
      if (input.session) input.session.resource ??= { close: closeLocal }
      yield { type: 'session_init', nativeSessionId: 'owner-s1' }
      yield { type: 'message_delta', text: 'Local reply' }
      yield { type: 'turn_complete' }
      return
    }
    if (inputs.length === 2) {
      yield { type: 'session_init', nativeSessionId: 'owner-s1' }
      yield { type: 'message_delta', text: 'Remote reply' }
      yield { type: 'turn_complete' }
      return
    }
    if (!input.signal.aborted) {
      await new Promise<void>((resolve) =>
        input.signal.addEventListener(
          'abort',
          () => {
            abortSeen = true
            resolve()
          },
          { once: true }
        )
      )
    }
  })

  try {
    woo.send({ content: 'Local turn' })
    await vi.waitFor(() => expect(woo.get().status).toBe('idle'))
    expect(closeLocal).not.toHaveBeenCalled()

    woo.send(
      { content: 'Remote turn' },
      {
        provider: 'feishu',
        externalMessageId: 'om_1',
        externalChatId: 'oc_1',
        senderTrustTier: 'owner',
        wooDirectOwner: {
          botId: 'bot-1',
          appId: 'cli_1',
          idType: 'union_id',
          id: 'on_1'
        }
      }
    )
    await vi.waitFor(() => expect(inputs).toHaveLength(2))
    await vi.waitFor(() => expect(woo.get().status).toBe('idle'))
    expect(closeLocal).toHaveBeenCalledOnce()

    woo.send({ content: 'Long turn to abort' })
    await vi.waitFor(() => expect(inputs).toHaveLength(3))
    expect(woo.abort()).toBe(true)
    await vi.waitFor(() => {
      expect(abortSeen).toBe(true)
      expect(woo.get().status).toBe('idle')
    })

    const orphanReq = {
      ...createStreamingAgentMessage(WOO_THREAD_ID, woo.get().agentId),
      senderType: 'user' as const,
      senderAgentId: null,
      status: 'done' as const,
      turnAnchor: false
    }
    insertMessageRow(db, orphanReq)
    const orphaned = {
      ...createStreamingAgentMessage(WOO_THREAD_ID, woo.get().agentId),
      turnAnchor: false
    }
    insertMessageRow(db, orphaned)
    db.prepare(
      "INSERT INTO woo_turns (id, request_message_id, response_message_id, state) VALUES ('orphan-turn', ?, ?, 'running')"
    ).run(orphanReq.id, orphaned.id)
    expect(
      reconcileStoppedTurn(
        runnerDeps,
        {
          db,
          repository,
          hasActiveTurnsInThread: () => false,
          setThreadStatus: (id, status) => repository.updateThreadStatus(id, status)
        },
        WOO_THREAD_ID,
        orphaned.id
      )
    ).toBe(true)
    expect(
      listThreadMessagesFromDb(db, WOO_THREAD_ID).find((m) => m.id === orphaned.id)?.status
    ).toBe('aborted')
    expect(db.prepare("SELECT state FROM woo_turns WHERE id = 'orphan-turn'").get()).toEqual({
      state: 'finished'
    })
  } finally {
    await runner.stop()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('bounds stalled background turns and clears timers on completion and shutdown', async () => {
  const database = new CowooDatabase(':memory:')
  const runner = {
    hasActiveTurnsInThread: () => false,
    startStreamingAgentMessage: vi
      .fn()
      .mockReturnValueOnce({ id: 'stuck' })
      .mockReturnValueOnce({ id: 'finished' })
      .mockReturnValueOnce({ id: 'shutdown' }),
    abortTurn: vi.fn()
  }
  const woo = new WooSessionService(
    database.db,
    resolveCowooPaths('/unused'),
    runner as unknown as ThreadTurnRunner,
    broadcast,
    () => ({ engine: 'claude', model: null, permissionMode: 'ask', reasoning: null })
  )
  vi.useFakeTimers()
  try {
    const stuck = woo.runInternal('Check', () => {}, 'a')
    await vi.advanceTimersByTimeAsync(300000)
    expect(await stuck).toMatchObject({ status: 'timeout' })
    expect(runner.abortTurn).toHaveBeenCalledWith(WOO_THREAD_ID, 'stuck')
    const finished = woo.runInternal('Review', () => {}, 'b')
    woo.turnFinished('finished')
    await finished
    const shutdown = woo.runInternal('Digest', () => {}, 'c', 'briefing')
    woo.dispose()
    expect(await shutdown).toMatchObject({ status: 'aborted' })
    await vi.advanceTimersByTimeAsync(300000)
    expect(runner.abortTurn).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
    database.close()
  }
})
