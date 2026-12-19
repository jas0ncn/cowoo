import { runCowooCli } from '@cowoo/cli'
import { mkdtempSync, rmSync } from 'node:fs'
import { chmod, mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CHIEF_AGENT_ID, CHIEF_THREAD_ID, formatThreadLink, type Message } from '@cowoo/shared'
import { FeishuConnectorProvider, type FeishuApiTransport } from '@cowoo/connector'
import { prepareChiefGroup } from '../connectors/connector-chief-group.js'
import { ConnectorRepository } from '../connectors/connector-repository.js'
import { ConnectorOutboundRenderer } from '../connectors/connector-outbound-renderer.js'
import { CodexAppServerAdapter } from '@cowoo/agent-engine'
import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import {
  enqueuePublicationHandoff,
  setHandoffStatus
} from '../coordinator/handoffs/handoff-dispatcher.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { createChiefWorkMcpTools } from '../mcp/chief-work-mcp-tools.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { configureDaemonMiddleware } from '../server/daemon-route-helpers.js'
import { registerChiefActionRoutes } from '../server/daemon-chief-action-routes.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { FollowUpsStore } from './follow-ups-store.js'
import { CHIEF_STORAGE_PROJECT_ID } from './chief-identity.js'
import { recoverChiefWorkDispatches } from './chief-work-dispatch.js'
import { getChiefWorkUpperBound, readChiefWorkChanges } from './chief-work-changes.js'
import { getChiefDispatchTarget, readChiefThreadEvidence, searchChiefWork } from './chief-work.js'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-chief-work-'))
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(paths.dbFile)
  cleanups.push(() => {
    database.close()
    rmSync(root, { force: true, recursive: true })
  })
  const { db } = database
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  const alpha = repository.createProjectWithManager({
    name: 'Alpha',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const beta = repository.createProjectWithManager({
    name: 'Beta',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const primary = repository.createThread({ projectId: alpha.project.id, title: 'Release' })
  const secondary = repository.createThread({ projectId: beta.project.id, title: 'Release' })
  const executor = repository.createAgent({
    scope: 'project',
    projectId: alpha.project.id,
    name: 'Executor',
    engine: 'codex',
    model: null,
    config: {}
  })
  const ref = { projectId: alpha.project.id, threadId: primary.id }
  const link = formatThreadLink(ref.projectId, ref.threadId)
  function message(fields: Partial<Message> = {}) {
    const row: Message = {
      id: randomUUID(),
      threadId: primary.id,
      senderType: 'user',
      senderAgentId: null,
      targetAgentId: null,
      content: 'Release plans',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 100,
      completedAt: fields.status === 'streaming' ? null : (fields.createdAt ?? 100),
      ...fields
    }
    insertMessageRow(db, row)
    return row
  }
  const request = message({ threadId: CHIEF_THREAD_ID })
  const turn = message({
    threadId: CHIEF_THREAD_ID,
    senderType: 'agent',
    senderAgentId: CHIEF_AGENT_ID,
    content: '',
    status: 'streaming',
    turnAnchor: true
  })
  db.prepare(`INSERT INTO chief_turns (id, request_message_id, response_message_id, state)
    VALUES (?, ?, ?, 'running')`).run(randomUUID(), request.id, turn.id)
  const caller = {
    projectId: CHIEF_STORAGE_PROJECT_ID,
    threadId: CHIEF_THREAD_ID,
    agentId: CHIEF_AGENT_ID,
    sourceMessageId: turn.id
  }
  const enqueueReport = vi.fn(() => true)
  const registerReportSource = vi.fn()
  const onPublicDeliveriesCommitted = vi.fn()
  const onMessagePublished = vi.fn()
  const onHandoffUpdated = vi.fn()
  const requestJson = vi.fn<FeishuApiTransport['requestJson']>()
  const adapter = new FeishuConnectorProvider({
    requestJson: requestJson as FeishuApiTransport['requestJson'],
    uploadFormData: vi.fn(),
    downloadBinary: vi.fn()
  })
  const connectorRepo = new ConnectorRepository(db)
  connectorRepo.ensureProvider('feishu')
  connectorRepo.updateProviderSettings('feishu', { enabled: true })
  const connectorDeps = {
    db,
    repository,
    connectorRepo,
    getAdapter: () => adapter,
    getBotCredentials: async () => ({
      appId: 'test-app',
      appSecret: 'test-secret',
      domain: 'feishu' as const
    })
  }
  const approveGroup = vi.fn(async (_turnId: string, _route: unknown, _text: string) => false)

  const isActive = vi.fn(() => true)
  const projectRoot = join(root, 'projects')
  let configuredProjectDirectory = projectRoot
  const tools = createChiefWorkMcpTools({
    db,
    paths,
    repository,
    memoryStore,
    isActive,
    enqueueReport,
    registerReportSource,
    getProjectDirectory: () => configuredProjectDirectory,
    onPublicDeliveriesCommitted,
    onMessagePublished,
    onHandoffUpdated,
    prepareGroup: (route) => prepareChiefGroup(connectorDeps, route),
    approveGroup,
    onProjectCreated: vi.fn(),
    onThreadCreated: vi.fn(),
    onAgentCreated: vi.fn()
  })
  return {
    db,
    paths,
    memoryStore,
    repository,
    alpha,
    beta,
    primary,
    secondary,
    executor,
    message,
    ref,
    link,
    caller,
    tools,
    request,
    projectRoot,
    setProjectDirectory: (path: string) => {
      configuredProjectDirectory = path
    },
    enqueueReport,
    registerReportSource,
    isActive,
    onPublicDeliveriesCommitted,
    onMessagePublished,
    onHandoffUpdated,
    requestJson,
    approveGroup,
    connectorDeps
  }
}

describe('Chief work lookup and evidence', () => {
  it('distinguishes projects and resolves explicit evidence even after archiving', () => {
    const { db, primary, secondary, ref, alpha, message } = fixture()
    const decision = message({ content: 'Move the release to Friday.' })
    message({ threadId: secondary.id, content: 'Release on Monday.' })
    expect(
      searchChiefWork(db, { query: 'Release', limit: 10 }).threads.map(({ threadId }) => threadId)
    ).toEqual(expect.arrayContaining([primary.id, secondary.id]))
    expect(
      searchChiefWork(db, { query: 'Friday', limit: 10 }).threads.map(({ threadId }) => threadId)
    ).toEqual([primary.id])
    expect(readChiefThreadEvidence(db, { ...ref, threadId: secondary.id, limit: 2 })).toBeNull()
    expect(readChiefThreadEvidence(db, { ...ref, limit: 2, messageId: 'missing' })).toBeNull()
    expect(
      readChiefThreadEvidence(db, { ...ref, limit: 2, messageId: decision.id })?.messages[0]
    ).toMatchObject({ messageId: decision.id, text: decision.content })
    db.prepare("UPDATE threads SET status = 'archived' WHERE id = ?").run(primary.id)
    expect(
      searchChiefWork(db, { query: 'Release', limit: 10 }).threads.map(({ threadId }) => threadId)
    ).toEqual([secondary.id])
    expect(readChiefThreadEvidence(db, { ...ref, limit: 2 })?.archived).toBe(true)
    expect(getChiefDispatchTarget(db, ref)?.eligible).toBe(false)
    expect(
      readChiefThreadEvidence(db, {
        projectId: alpha.project.id,
        threadId: alpha.thread.id,
        limit: 2
      })
    ).toBeNull()
    expect(
      readChiefThreadEvidence(db, {
        projectId: alpha.project.id,
        threadId: alpha.thread.id,
        limit: 2,
        includeDirect: true
      })?.visibility
    ).toBe('direct')
    expect(
      readChiefThreadEvidence(db, {
        projectId: CHIEF_STORAGE_PROJECT_ID,
        threadId: CHIEF_THREAD_ID,
        limit: 2,
        includeDirect: true
      })
    ).toBeNull()
  })

  it('uses explicit assignments rather than the last speaker and rechecks group audience', () => {
    const { db, alpha, executor, message, ref } = fixture()
    const assignment = message({ targetAgentId: executor.id })
    message({ senderType: 'agent', senderAgentId: alpha.manager.id, content: 'Acknowledged.' })
    expect(getChiefDispatchTarget(db, ref)?.recipient).toMatchObject({
      id: executor.id,
      reason: 'user_assignment',
      sourceMessageId: assignment.id
    })
    expect(
      getChiefDispatchTarget(db, { ...ref, agentId: alpha.manager.id })?.recipient
    ).toMatchObject({ id: alpha.manager.id, reason: 'explicit' })
    const binding = bindGroup(db, ref)
    expect(getChiefDispatchTarget(db, ref)).toMatchObject({
      eligible: false,
      audience: { kind: 'unknown', groups: [{ bindingId: binding.id }] }
    })
  })
})

function bindGroup(db: CowooDatabase['db'], ref: { projectId: string; threadId: string }) {
  db.exec(`INSERT INTO connector_bots
    (id, provider, scope, external_app_id, secret_ciphertext, created_at, updated_at)
    VALUES ('test-bot', 'feishu', 'global', 'test-app', 'fixture', 100, 100)`)
  db.prepare(`INSERT INTO connector_channel_bindings
    (id, provider, scope, project_id, thread_id, external_chat_id, chat_mode, group_name, creating_bot_id, status, created_at, updated_at)
    VALUES ('group', 'feishu', 'thread', ?, ?, 'external-group', 'chat', 'Test group', 'test-bot', 'active', 100, 100)`).run(
    ref.projectId,
    ref.threadId
  )
  return { id: 'group' }
}

describe('Chief work changes', () => {
  it('resumes a frozen range across identical timestamps and defers backdated or newly finished rows', () => {
    const { db, primary, executor, alpha, message } = fixture()
    const after = getChiefWorkUpperBound(db)
    const first = message({ content: 'First commitment' })
    const second = message({ content: 'Middle decision' })
    const direct = message({ threadId: alpha.thread.id, content: 'Private draft' })
    const pending = message({
      senderType: 'agent',
      senderAgentId: executor.id,
      content: 'Pending text',
      status: 'streaming'
    })
    message({ senderType: 'agent', senderAgentId: CHIEF_AGENT_ID, content: 'Chief coordination' })
    const delivery = enqueuePublicationHandoff(
      db,
      primary.id,
      first.id,
      alpha.manager.id,
      executor,
      'Investigate',
      100
    )!
    setHandoffStatus(db, delivery.id, 'dispatched', 100)
    const through = getChiefWorkUpperBound(db)
    const page = readChiefWorkChanges(db, { after, through, limit: 2 })
    expect(page.changes.map((event) => event.kind === 'message' && event.messageId)).toEqual([
      first.id,
      second.id
    ])
    const late = message({ createdAt: 10 })
    db.prepare("UPDATE messages SET status = 'done' WHERE id = ?").run(pending.id)
    expect(readChiefWorkChanges(db, { after, through, limit: 2 })).toEqual(page)
    const next = readChiefWorkChanges(db, { after: page.nextAfter, through, limit: 10 })
    expect(next.changes.map(({ kind }) => kind)).toEqual(['direct_activity', 'handoff', 'handoff'])
    expect(JSON.stringify(next)).not.toContain(direct.content)
    expect(JSON.stringify(next)).not.toContain(direct.id)
    expect(next.changes.slice(1)).toMatchObject([{ status: 'queued' }, { status: 'dispatched' }])
    expect(next.nextAfter).toBe(through)
    expect(
      readChiefWorkChanges(db, { after: through, through: getChiefWorkUpperBound(db), limit: 10 })
        .changes
    ).toMatchObject([{ messageId: late.id }, { messageId: pending.id }])
  })
})

describe('Chief work MCP tools', () => {
  it('binds discovery and calls to the authenticated active Chief turn', async () => {
    const { db, ref, executor, caller, tools, isActive } = fixture()
    const app = new Hono()
    const credentials = new TurnMcpCredentials()
    configureDaemonMiddleware(app, 'daemon-test-token', credentials)
    registerChiefActionRoutes(app, { db, chiefTools: tools, canUseTurnConversation: isActive })
    const controller = new AbortController()
    const chiefToken = credentials.issue(caller, false, controller.signal)
    const otherCaller = { ...ref, agentId: executor.id, sourceMessageId: 'regular-turn' }
    const otherToken = credentials.issue(otherCaller, false, controller.signal)
    const post = (path: string, token: string, data: object) =>
      app.request(path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      })
    async function cli(args: string[], stdin?: string) {
      let stdout = ''
      let stderr = ''
      const code = await runCowooCli(
        ['chief', ...args],
        {
          stdin,
          stdout: (chunk) => {
            stdout += chunk
          },
          stderr: (chunk) => {
            stderr += chunk
          }
        },
        {
          connection: { baseUrl: 'http://localhost', token: chiefToken, mode: 'agent_turn' },
          fetchImpl: async (url, init) => app.request(String(url), init)
        }
      )
      return { code, stdout, stderr }
    }
    const brief = await cli(['list', '--brief'])
    expect(brief.code).toBe(0)
    expect(brief.stdout).toContain('chief_search_work')
    expect(brief.stdout).not.toContain('inputSchema')
    const detail = await cli(['list', 'chief_search_work'])
    expect(JSON.parse(detail.stdout)).toMatchObject({
      tools: [{ name: 'chief_search_work', inputSchema: expect.any(Object) }]
    })
    const search = await cli(
      ['call', 'chief_search_work', '--stdin'],
      '{"query":"Release","limit":5}'
    )
    expect(search.code).toBe(0)
    expect(search.stdout).toContain('threads')
    const denied = await cli(['call', 'reply_to_chief'])
    expect(denied.code).not.toBe(0)
    expect(denied.stderr).toContain('Action unavailable')
    const chiefCall = { caller, name: 'chief_search_work', arguments: { query: 'Release' } }
    expect((await post('/api/chief/actions/call', otherToken, chiefCall)).status).toBe(400)
    const rejected = await post('/api/chief/actions/call', otherToken, { name: chiefCall.name })
    expect(await rejected.json()).toMatchObject({ isError: true })
    const found = await post('/api/chief/actions/list', chiefToken, {})
    expect(await found.json()).toMatchObject({
      tools: expect.arrayContaining([expect.objectContaining({ name: 'chief_search_work' })])
    })
    const allowed = await post('/api/chief/actions/call', chiefToken, {
      name: chiefCall.name,
      arguments: chiefCall.arguments
    })
    expect(await allowed.json()).not.toHaveProperty('isError')
    isActive.mockReturnValue(false)
    expect(JSON.parse((await cli(['list', 'chief_search_work'])).stdout)).toEqual({ tools: [] })
    const expired = await post('/api/chief/actions/list', chiefToken, {})
    expect(await expired.json()).toEqual({ tools: [] })
  })

  it('resumes the original recipient session through the existing relay runner', async () => {
    const {
      db,
      paths,
      repository,
      memoryStore,
      ref,
      executor,
      message,
      link,
      caller,
      tools,
      onPublicDeliveriesCommitted
    } = fixture()
    const runner = new ThreadTurnRunner({
      db,
      paths,
      repository,
      memoryStore,
      broadcast: () => {},
      getDaemonUrl: () => 'http://127.0.0.1:1',
      daemonToken: 'test-token'
    })
    db.prepare("UPDATE messages SET status = 'streaming' WHERE id = ?").run(caller.sourceMessageId)
    const adapter = vi
      .spyOn(CodexAppServerAdapter.prototype, 'runTurn')
      .mockImplementation(async function* (input) {
        await new Promise<void>((resolve) =>
          input.signal?.addEventListener('abort', () => resolve(), { once: true })
        )
        yield { type: 'turn_complete' }
      })
    try {
      const assignment = message({ targetAgentId: executor.id })
      db.prepare(`INSERT INTO thread_agent_sessions
        (thread_id, agent_id, transport, engine, native_session_id, updated_at)
        VALUES (?, ?, 'codex-app-server', 'codex', 'existing-native-session', 1)`).run(
        ref.threadId,
        executor.id
      )
      onPublicDeliveriesCommitted.mockImplementation((threadId: string) =>
        runner.dispatchPublishedMessages(threadId)
      )
      const outcome = await tools.call(caller, 'chief_dispatch_work', {
        link,
        revision: getChiefDispatchTarget(db, ref)!.revision,
        operationKey: 'resume-executor',
        text: 'Change the delivery date.',
        replyTo: assignment.id
      })
      expect(outcome.isError, outcome.content[0]?.text).toBeUndefined()
      await vi.waitFor(() => expect(adapter).toHaveBeenCalledOnce())
      expect(adapter.mock.calls[0]?.[0]).toMatchObject({
        resumeHandle: { nativeSessionId: 'existing-native-session' },
        prompt: expect.stringContaining('Change the delivery date.')
      })
      expect(adapter.mock.calls[0]?.[0].prompt).toContain('[Task from "Chief"]')
      expect(
        db
          .prepare('SELECT agent_id FROM thread_agent_sessions WHERE thread_id = ?')
          .all(ref.threadId)
      ).toEqual([{ agent_id: executor.id }])
    } finally {
      await runner.stop()
      adapter.mockRestore()
    }
  })

  it('rejects a regular agent and a Chief turn after it ends', async () => {
    const { caller, tools, executor, isActive } = fixture()
    expect(
      await tools.call({ ...caller, agentId: executor.id }, 'chief_search_work', {})
    ).toMatchObject({ isError: true })
    isActive.mockReturnValue(false)
    expect(await tools.call(caller, 'chief_search_work', {})).toMatchObject({ isError: true })
  })

  it('queues a single verified destination and correlates only the designated recipient’s replies', async () => {
    const {
      db,
      message,
      executor,
      alpha,
      ref,
      link,
      caller,
      tools,
      registerReportSource,
      request,
      onMessagePublished,
      onPublicDeliveriesCommitted,
      enqueueReport
    } = fixture()
    const source = message({ targetAgentId: executor.id })
    db.prepare(`INSERT INTO thread_agent_sessions
      (thread_id, agent_id, transport, engine, native_session_id, updated_at)
      VALUES (?, ?, 'codex-app-server', 'codex', 'existing-native-session', 1)`).run(
      ref.threadId,
      executor.id
    )
    const inspected = getChiefDispatchTarget(db, ref)!
    expect(inspected.recipient?.hasSession).toBe(true)
    const input = {
      link,
      revision: inspected.revision,
      operationKey: 'move-release',
      text: `Move the release to Friday. Ask @${alpha.manager.name} for context if needed.`,
      replyTo: source.id
    }
    const post = () => tools.call(caller, 'chief_dispatch_work', input)
    const results = await Promise.all([post(), post()])
    expect(results[0]?.isError).toBeUndefined()
    expect(results[1]?.isError).toBeUndefined()
    const sent = JSON.parse(results[0]!.content[0]!.text)
    expect(sent).toMatchObject({
      local: 'published',
      groupSync: 'not_applicable',
      handoffStatus: 'queued',
      agentId: executor.id,
      requestId: request.id,
      hadSession: true
    })
    expect(JSON.parse(results[1]!.content[0]!.text).messageId).toBe(sent.messageId)
    expect(onMessagePublished).toHaveBeenCalledOnce()
    expect(onPublicDeliveriesCommitted).toHaveBeenCalledExactlyOnceWith(ref.threadId)
    expect(registerReportSource).toHaveBeenCalledExactlyOnceWith(
      request.id,
      ref.threadId,
      executor.id
    )
    expect(onMessagePublished.mock.calls[0]?.[0]).toMatchObject({
      threadId: ref.threadId,
      senderAgentId: CHIEF_AGENT_ID,
      replyToMessageId: source.id
    })
    tools.onProjectPublication(
      message({
        senderType: 'agent',
        senderAgentId: alpha.manager.id,
        replyToMessageId: sent.messageId
      })
    )
    expect(enqueueReport).not.toHaveBeenCalled()
    const reply = message({
      senderType: 'agent',
      senderAgentId: executor.id,
      replyToMessageId: sent.messageId
    })
    tools.onProjectPublication(reply)
    expect(enqueueReport).toHaveBeenCalledWith(
      expect.objectContaining({
        requestMessageId: request.id,
        sourceThreadId: ref.threadId,
        sourceMessageId: reply.id
      }),
      executor.id
    )
    const receipt = await tools.call(caller, 'chief_read_dispatch_receipt', {
      messageId: sent.messageId
    })
    expect(JSON.parse(receipt.content[0]!.text).replies).toEqual([{ messageId: reply.id }])
    setHandoffStatus(db, sent.handoffId, 'dispatched')
    recoverChiefWorkDispatches(db)
    expect(JSON.parse((await post()).content[0]!.text)).toMatchObject({
      messageId: sent.messageId,
      handoffStatus: 'queued'
    })
    expect(onMessagePublished).toHaveBeenCalledOnce()
  })

  it('blocks a group binding added after inspection without publishing', async () => {
    const { db, ref, link, caller, tools, onMessagePublished, onPublicDeliveriesCommitted } =
      fixture()
    const { revision } = getChiefDispatchTarget(db, ref)!
    bindGroup(db, ref)
    const outcome = await tools.call(caller, 'chief_dispatch_work', {
      link,
      revision,
      operationKey: 'blocked',
      text: 'Do not deliver this.'
    })
    expect(outcome).toMatchObject({ isError: true })
    expect(outcome.content[0]?.text).toMatch(/audience|destination changed/)
    expect(onMessagePublished).not.toHaveBeenCalled()
    expect(onPublicDeliveriesCommitted).not.toHaveBeenCalled()
  })

  it('creates project resources on demand and keeps concurrent retries on the original resources', async () => {
    const { caller, tools, projectRoot, repository, db } = fixture()
    const open = { name: 'New launch', operationKey: 'project' }
    const results = await Promise.all([
      tools.call(caller, 'chief_create_work_project', open),
      tools.call(caller, 'chief_create_work_project', open)
    ])
    expect(results.every(({ isError }) => !isError)).toBe(true)
    const opened = results.map((result) => JSON.parse(result.content[0]!.text))
    expect(opened[0].projectId).toBe(opened[1].projectId)
    expect(opened[0].managerId).toBe(opened[1].managerId)
    expect(dirname(opened[0].directory)).toBe(await realpath(projectRoot))
    expect((await stat(opened[0].directory)).isDirectory()).toBe(true)
    expect(repository.listProjects().filter(({ name }) => name === open.name)).toHaveLength(1)
    const projectId = opened[0].projectId
    const ensure = {
      projectId,
      operationKey: 'team',
      roles: [
        { name: 'Lead', scope_summary: 'Coordinate work', identity_md: 'Coordinate work' },
        { name: 'Release', scope_summary: 'Own release', identity_md: 'Own release' }
      ]
    }
    const firstTeam = JSON.parse(
      (await tools.call(caller, 'chief_ensure_work_team', ensure)).content[0]!.text
    )
    const retryTeam = JSON.parse(
      (await tools.call(caller, 'chief_ensure_work_team', ensure)).content[0]!.text
    )
    expect(firstTeam).toMatchObject([
      { agentId: opened[0].managerId, created: false },
      { created: true }
    ])
    expect(retryTeam).toMatchObject(
      firstTeam.map((role: { agentId: string }) => ({ ...role, created: false }))
    )
    const thread = { projectId, title: 'Launch checklist', operationKey: 'thread' }
    const firstThread = JSON.parse(
      (await tools.call(caller, 'chief_create_work_thread', thread)).content[0]!.text
    )
    const retryThread = JSON.parse(
      (await tools.call(caller, 'chief_create_work_thread', thread)).content[0]!.text
    )
    expect(retryThread).toMatchObject({ threadId: firstThread.threadId, reused: true })
    db.prepare('DELETE FROM threads WHERE id = ?').run(firstThread.threadId)
    expect(await tools.call(caller, 'chief_create_work_thread', thread)).toMatchObject({
      isError: true
    })
  })
})

describe('Chief project directory recovery', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'retains one follow-up for a real permission failure and resumes the original creation once',
    async () => {
      const env = fixture()
      const { db, paths, caller, tools, request, repository, projectRoot } = env
      await mkdir(projectRoot, { mode: 0o500 })
      const followUps = new FollowUpsStore(paths)
      const chief = { kind: 'chief' } as const
      await followUps.update(chief, () => '## Unrelated work\n- Next: Continue the launch\n')
      const input = { name: 'Launch', operationKey: 'launch' }
      const attempt = () => tools.call(caller, 'chief_create_work_project', input)
      try {
        const outcomes = await Promise.all([attempt(), attempt()])
        for (const outcome of outcomes) {
          expect(JSON.parse(outcome.content[0]!.text)).toMatchObject({
            status: 'blocked',
            requestId: request.id,
            operationKey: input.operationKey,
            code: 'EACCES',
            followUpSaved: true,
            recovery: expect.stringContaining('Settings → Chief Agent')
          })
        }
        expect(await readdir(projectRoot)).toEqual([])
        expect(repository.listProjects().find(({ name }) => name === input.name)).toBeUndefined()
        const pending = await followUps.read(chief)
        expect(pending.content.match(/## Create project: Launch/g)).toHaveLength(1)
        expect(pending.content).toContain(request.id)
        expect(
          db
            .prepare(
              "SELECT result_json FROM chief_work_operations WHERE request_id = ? AND kind = 'project'"
            )
            .get(request.id)
        ).toMatchObject({ result_json: null })
      } finally {
        await chmod(projectRoot, 0o700)
      }

      const resumeCaller = sendProjectResumeTurn(env)
      const resume = () =>
        tools.call(resumeCaller, 'chief_create_work_project', {
          ...input,
          resumeRequestId: request.id
        })
      const receipts = (await Promise.all([resume(), resume()])).map((result) =>
        JSON.parse(result.content[0]!.text)
      )
      expect(receipts[0].projectId).toBe(receipts[1].projectId)
      expect(receipts[0].directory).toBe(receipts[1].directory)
      expect(await readdir(projectRoot)).toHaveLength(1)
      expect(repository.listProjects().filter(({ name }) => name === input.name)).toHaveLength(1)
      expect((await followUps.read(chief)).content).toContain('## Unrelated work')
      expect((await followUps.read(chief)).content).not.toContain('## Create project: Launch')
    }
  )

  it('uses a changed default only when the owner resumes a blocked operation', async () => {
    const env = fixture()
    const { caller, tools, projectRoot, request, repository, setProjectDirectory } = env
    await writeFile(projectRoot, 'Existing file')
    const input = { name: 'New site', operationKey: 'site' }
    const blocked = await tools.call(caller, 'chief_create_work_project', input)
    expect(JSON.parse(blocked.content[0]!.text)).toMatchObject({
      status: 'blocked',
      followUpSaved: true,
      reason: expect.stringMatching(/directory|file/)
    })
    const newRoot = join(dirname(projectRoot), 'new-projects')
    setProjectDirectory(newRoot)
    await expect(stat(newRoot)).rejects.toMatchObject({ code: 'ENOENT' })
    const resumeCaller = sendProjectResumeTurn(env)
    const recovered = await tools.call(resumeCaller, 'chief_create_work_project', {
      ...input,
      resumeRequestId: request.id
    })
    expect(recovered.isError, recovered.content[0]?.text).toBeUndefined()
    const result = JSON.parse(recovered.content[0]!.text)
    expect(dirname(result.directory)).toBe(await realpath(newRoot))
    expect((await stat(projectRoot)).isFile()).toBe(true)
    expect(repository.listProjects().filter(({ name }) => name === input.name)).toHaveLength(1)
  })
})

function sendProjectResumeTurn({ caller, db, message }: ReturnType<typeof fixture>) {
  db.prepare("UPDATE chief_turns SET state = 'finished' WHERE response_message_id = ?").run(
    caller.sourceMessageId
  )
  const user = message({
    threadId: CHIEF_THREAD_ID,
    content: 'The directory is fixed. Resume the project.'
  })
  const turn = message({
    threadId: CHIEF_THREAD_ID,
    senderType: 'agent',
    senderAgentId: CHIEF_AGENT_ID,
    content: '',
    status: 'streaming',
    turnAnchor: true
  })
  db.prepare(`INSERT INTO chief_turns (id, request_message_id, response_message_id, state)
    VALUES (?, ?, ?, 'running')`).run(randomUUID(), user.id, turn.id)
  return { ...caller, sourceMessageId: turn.id }
}

describe('Chief group dispatch', () => {
  it('publishes as Chief, records rejection separately, and retries only the original topic card', async () => {
    const {
      db,
      ref,
      link,
      caller,
      tools,
      requestJson,
      connectorDeps,
      onMessagePublished,
      onHandoffUpdated,
      message
    } = fixture()
    const original = JSON.parse(
      (
        await tools.call(caller, 'chief_dispatch_work', {
          link,
          revision: getChiefDispatchTarget(db, ref)!.revision,
          operationKey: 'original',
          text: 'Release on Wednesday.'
        })
      ).content[0]!.text
    )
    onMessagePublished.mockClear()
    const redirectRequest = message({ threadId: CHIEF_THREAD_ID })
    const redirectTurn = message({
      threadId: CHIEF_THREAD_ID,
      senderType: 'agent',
      senderAgentId: CHIEF_AGENT_ID,
      status: 'streaming',
      turnAnchor: true,
      content: ''
    })
    db.prepare(`INSERT INTO chief_turns (id, request_message_id, response_message_id, state)
      VALUES (?, ?, ?, 'running')`).run(randomUUID(), redirectRequest.id, redirectTurn.id)
    const redirectCaller = { ...caller, sourceMessageId: redirectTurn.id }
    bindGroup(db, ref)
    db.exec(
      "UPDATE connector_channel_bindings SET scope = 'project', thread_id = NULL WHERE id = 'group'"
    )
    connectorDeps.connectorRepo.upsertThreadLink({
      provider: 'feishu',
      externalChatId: 'external-group',
      externalThreadKey: 'topic',
      threadId: ref.threadId,
      rootMessageId: 'topic-root',
      lastAddressedAgentId: null
    })
    let submissions = 0
    requestJson.mockImplementation(async (_credentials, { method }) => {
      if (method === 'GET')
        return {
          code: 0,
          data: { external: false, chat_mode: 'topic', chat_type: 'private' }
        } as never
      if (++submissions === 1) return { code: 230013, msg: 'Message rejected' } as never
      return { code: 0, data: { message_id: 'feishu-message' } } as never
    })
    const renderer = new ConnectorOutboundRenderer(connectorDeps)
    onMessagePublished.mockImplementation((published) =>
      renderer.handleDaemonEvent({ kind: 'message_created', message: published })
    )
    onHandoffUpdated.mockImplementation((handoff) =>
      renderer.handleDaemonEvent({ kind: 'handoff_updated', handoff })
    )
    const inspect = JSON.parse(
      (await tools.call(caller, 'chief_inspect_destination', { link })).content[0]!.text
    )
    expect(inspect).toMatchObject({
      eligible: true,
      audience: { kind: 'internal', activeBindingId: 'group' }
    })
    const input = {
      link,
      revision: inspect.revision,
      groupBindingId: 'group',
      confidential: false,
      operationKey: 'redirect-release',
      supersedesMessageId: original.messageId,
      text: 'Move the release to Friday.'
    }
    const published = JSON.parse(
      (await tools.call(redirectCaller, 'chief_dispatch_work', input)).content[0]!.text
    )
    expect(published).toMatchObject({
      local: 'published',
      groupSync: 'failed',
      groupBindingId: 'group'
    })
    expect(onMessagePublished).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id: published.messageId,
        senderAgentId: CHIEF_AGENT_ID
      })
    )
    expect(
      JSON.parse(
        (
          await tools.call(redirectCaller, 'chief_read_dispatch_receipt', {
            messageId: original.messageId
          })
        ).content[0]!.text
      )
    ).toMatchObject({
      handoffStatus: 'cancelled',
      supersededByRequestId: redirectRequest.id
    })
    const retry = () =>
      tools.call(redirectCaller, 'chief_retry_group_sync', { messageId: published.messageId })
    const [first] = await Promise.all([retry(), retry()])
    expect(JSON.parse(first.content[0]!.text)).toMatchObject({
      local: 'published',
      groupSync: 'synced',
      externalMessageId: 'feishu-message'
    })
    const post = requestJson.mock.calls.filter(([, { method }]) => method === 'POST')
    expect(post).toHaveLength(2)
    expect(post[0]![1]).toEqual(post[1]![1])
    expect(post[0]![1]).toMatchObject({
      path: '/open-apis/im/v1/messages/topic-root/reply',
      body: { uuid: published.messageId, reply_in_thread: true }
    })
    const body = post[0]![1].body as { content: string }
    expect(JSON.parse(body.content)).toMatchObject({
      header: { title: { content: 'Chief' } },
      body: { elements: [{ content: '@Lead Move the release to Friday.' }] }
    })
    const anchor = createStreamingAgentMessage(ref.threadId, published.agentId)
    insertMessageRow(db, anchor, published.handoffId)
    renderer.handleDaemonEvent({ kind: 'message_created', message: anchor })
    const reply: Message = {
      ...createStreamingAgentMessage(ref.threadId, published.agentId),
      turnId: anchor.id,
      turnAnchor: false,
      status: 'done',
      content: 'Unapproved relay reply'
    }
    insertMessageRow(db, reply)
    renderer.handleDaemonEvent({ kind: 'message_created', message: reply })
    db.prepare(`UPDATE chief_work_operations SET result_json =
      json_remove(json_set(result_json, '$.group.status', 'sending'), '$.group.externalMessageId')
      WHERE kind = 'dispatch' AND json_extract(result_json, '$.messageId') = ?`).run(
      published.messageId
    )
    recoverChiefWorkDispatches(db)
    expect(await retry()).toMatchObject({ content: first.content })
    expect(await tools.call(redirectCaller, 'chief_dispatch_work', input)).toMatchObject({
      content: first.content
    })
    expect(requestJson.mock.calls.filter(([, { method }]) => method === 'POST')).toHaveLength(2)
    expect(onMessagePublished).toHaveBeenCalledOnce()
  })

  it('requires approval for unknown audiences and refuses external, confidential and changed groups', async () => {
    const { db, ref, link, caller, tools, requestJson, approveGroup, onMessagePublished } =
      fixture()
    bindGroup(db, ref)
    const input = () => ({
      link,
      revision: getChiefDispatchTarget(db, ref)!.revision,
      groupBindingId: 'group',
      confidential: false,
      operationKey: 'redirect',
      text: 'Public release date'
    })
    const dispatch = (options = {}) =>
      tools.call(caller, 'chief_dispatch_work', { ...input(), ...options })
    requestJson.mockResolvedValueOnce({ code: 0, data: { external: true, chat_mode: 'group' } })
    expect((await dispatch()).content[0]?.text).toMatch(/external audience/)
    expect((await dispatch({ confidential: true })).content[0]?.text).toMatch(/Confidential/)
    expect(approveGroup).not.toHaveBeenCalled()

    requestJson.mockResolvedValue({ code: 0, data: {} })
    expect((await dispatch()).content[0]?.text).toMatch(/Owner did not approve/)
    expect(approveGroup).toHaveBeenCalledWith(
      caller.sourceMessageId,
      expect.objectContaining({ bindingId: 'group', chatId: 'external-group' }),
      expect.stringContaining('Public release date')
    )
    approveGroup.mockImplementationOnce(async () => {
      db.exec(
        "UPDATE connector_channel_bindings SET external_chat_id = 'replacement-group' WHERE id = 'group'"
      )
      return true
    })
    expect((await dispatch()).content[0]?.text).toMatch(/destination changed/)
    expect(onMessagePublished).not.toHaveBeenCalled()
    expect(requestJson.mock.calls.every(([, { method }]) => method === 'GET')).toBe(true)

    approveGroup.mockResolvedValueOnce(true)
    requestJson.mockImplementation(async (_credentials, opts) => {
      if (opts.method === 'POST') return { code: 0, data: { message_id: 'remote' } } as never
      return { code: 0, data: {} } as never
    })
    const approved = JSON.parse((await dispatch()).content[0]!.text)
    expect(approved).toMatchObject({ local: 'published', groupSync: 'synced' })
    expect(requestJson.mock.calls.at(-1)?.[1]).toMatchObject({
      method: 'POST',
      body: { receive_id: 'replacement-group' }
    })
  })

  it('keeps uncertain delivery from being sent again', async () => {
    const { db, ref, link, caller, tools, requestJson } = fixture()
    bindGroup(db, ref)
    requestJson
      .mockResolvedValueOnce({
        code: 0,
        data: { external: false, chat_mode: 'group', chat_type: 'private' }
      })
      .mockRejectedValueOnce(new Error('Disconnected before acknowledgement'))
    const initial = await tools.call(caller, 'chief_dispatch_work', {
      link,
      revision: getChiefDispatchTarget(db, ref)!.revision,
      groupBindingId: 'group',
      confidential: false,
      operationKey: 'redirect',
      text: 'Public release date'
    })
    const receipt = JSON.parse(initial.content[0]!.text)
    expect(receipt).toMatchObject({ local: 'published', groupSync: 'uncertain' })
    recoverChiefWorkDispatches(db)
    expect(
      await tools.call(caller, 'chief_retry_group_sync', { messageId: receipt.messageId })
    ).toEqual(initial)
    expect(requestJson).toHaveBeenCalledTimes(2)
  })
})
