import { briefingPreview, BriefingService } from './planner/briefing-service.js'
import { reportEvidence } from './follow-ups/report-evidence.js'
import { handleWooReport } from './follow-ups/follow-up-report.js'
import { runPatrolAction, type PatrolActions } from './planner/patrol-actions.js'
import type { PrivateInquiryService } from './private-inquiry-service.js'
import { PlanStore } from './planner/plan-store.js'
import { runCowooCli } from '@cowoo/cli'
import { mkdtempSync, rmSync } from 'node:fs'
import { chmod, mkdir, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { WOO_AGENT_ID, WOO_THREAD_ID, formatThreadLink, type Message } from '@cowoo/shared'
import { FeishuConnectorProvider, type FeishuApiTransport } from '@cowoo/connector'
import { prepareWooGroup } from '../connectors/connector-woo-group.js'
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
import { createWooWorkMcpTools } from '../mcp/woo-work-mcp-tools.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { configureDaemonMiddleware } from '../server/daemon-route-helpers.js'
import { registerWooActionRoutes } from '../server/daemon-woo-action-routes.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { WooPlanCreate } from '@cowoo/shared'
import { WOO_STORAGE_PROJECT_ID } from './woo-identity.js'
import { recoverWooWorkDispatches } from './woo-work-dispatch.js'
import { getWooWorkUpperBound, readWooWorkChanges } from './woo-work-changes.js'
import { getWooDispatchTarget, readWooThreadEvidence, searchWooWork } from './woo-work.js'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-woo-work-'))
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
  const request = message({ threadId: WOO_THREAD_ID })
  const turn = message({
    threadId: WOO_THREAD_ID,
    senderType: 'agent',
    senderAgentId: WOO_AGENT_ID,
    content: '',
    status: 'streaming',
    turnAnchor: true
  })
  db.prepare(`INSERT INTO woo_turns (id, request_message_id, response_message_id, state)
    VALUES (?, ?, ?, 'running')`).run(randomUUID(), request.id, turn.id)
  const caller = {
    projectId: WOO_STORAGE_PROJECT_ID,
    threadId: WOO_THREAD_ID,
    agentId: WOO_AGENT_ID,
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
  const tools = createWooWorkMcpTools({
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
    prepareGroup: (route) => prepareWooGroup(connectorDeps, route),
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

describe('Woo work lookup and evidence', () => {
  it('distinguishes projects and resolves explicit evidence even after archiving', () => {
    const { db, primary, secondary, ref, alpha, message } = fixture()
    const decision = message({ content: 'Move the release to Friday.' })
    message({ threadId: secondary.id, content: 'Release on Monday.' })
    expect(
      searchWooWork(db, { query: 'Release', limit: 10 }).threads.map(({ threadId }) => threadId)
    ).toEqual(expect.arrayContaining([primary.id, secondary.id]))
    expect(
      searchWooWork(db, { query: 'Friday', limit: 10 }).threads.map(({ threadId }) => threadId)
    ).toEqual([primary.id])
    expect(readWooThreadEvidence(db, { ...ref, threadId: secondary.id, limit: 2 })).toBeNull()
    expect(readWooThreadEvidence(db, { ...ref, limit: 2, messageId: 'missing' })).toBeNull()
    expect(
      readWooThreadEvidence(db, { ...ref, limit: 2, messageId: decision.id })?.messages[0]
    ).toMatchObject({ messageId: decision.id, text: decision.content })
    db.prepare("UPDATE threads SET status = 'archived' WHERE id = ?").run(primary.id)
    expect(
      searchWooWork(db, { query: 'Release', limit: 10 }).threads.map(({ threadId }) => threadId)
    ).toEqual([secondary.id])
    expect(readWooThreadEvidence(db, { ...ref, limit: 2 })?.archived).toBe(true)
    expect(getWooDispatchTarget(db, ref)?.eligible).toBe(false)
    expect(
      readWooThreadEvidence(db, {
        projectId: alpha.project.id,
        threadId: alpha.thread.id,
        limit: 2
      })
    ).toBeNull()
    expect(
      readWooThreadEvidence(db, {
        projectId: alpha.project.id,
        threadId: alpha.thread.id,
        limit: 2,
        includeDirect: true
      })?.visibility
    ).toBe('direct')
    expect(
      readWooThreadEvidence(db, {
        projectId: WOO_STORAGE_PROJECT_ID,
        threadId: WOO_THREAD_ID,
        limit: 2,
        includeDirect: true
      })
    ).toBeNull()
  })

  it('uses explicit assignments rather than the last speaker and rechecks group audience', () => {
    const { db, alpha, executor, message, ref } = fixture()
    const assignment = message({ targetAgentId: executor.id })
    message({ senderType: 'agent', senderAgentId: alpha.manager.id, content: 'Acknowledged.' })
    expect(getWooDispatchTarget(db, ref)?.recipient).toMatchObject({
      id: executor.id,
      reason: 'user_assignment',
      sourceMessageId: assignment.id
    })
    expect(
      getWooDispatchTarget(db, { ...ref, agentId: alpha.manager.id })?.recipient
    ).toMatchObject({ id: alpha.manager.id, reason: 'explicit' })
    const binding = bindGroup(db, ref)
    expect(getWooDispatchTarget(db, ref)).toMatchObject({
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

describe('Woo work changes', () => {
  it('resumes a frozen range across identical timestamps and defers backdated or newly finished rows', () => {
    const { db, primary, executor, alpha, message } = fixture()
    const after = getWooWorkUpperBound(db)
    const first = message({ content: 'First commitment' })
    const second = message({ content: 'Middle decision' })
    const direct = message({ threadId: alpha.thread.id, content: 'Private draft' })
    const pending = message({
      senderType: 'agent',
      senderAgentId: executor.id,
      content: 'Pending text',
      status: 'streaming'
    })
    message({ senderType: 'agent', senderAgentId: WOO_AGENT_ID, content: 'Woo coordination' })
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
    const through = getWooWorkUpperBound(db)
    const page = readWooWorkChanges(db, { after, through, limit: 2 })
    expect(page.changes.map((event) => event.kind === 'message' && event.messageId)).toEqual([
      first.id,
      second.id
    ])
    const late = message({ createdAt: 10 })
    db.prepare("UPDATE messages SET status = 'done' WHERE id = ?").run(pending.id)
    expect(readWooWorkChanges(db, { after, through, limit: 2 })).toEqual(page)
    const next = readWooWorkChanges(db, { after: page.nextAfter, through, limit: 10 })
    expect(next.changes.map(({ kind }) => kind)).toEqual(['direct_activity', 'handoff', 'handoff'])
    expect(JSON.stringify(next)).not.toContain(direct.content)
    expect(JSON.stringify(next)).not.toContain(direct.id)
    expect(next.changes.slice(1)).toMatchObject([{ status: 'queued' }, { status: 'dispatched' }])
    expect(next.nextAfter).toBe(through)
    expect(
      readWooWorkChanges(db, { after: through, through: getWooWorkUpperBound(db), limit: 10 })
        .changes
    ).toMatchObject([{ messageId: late.id }, { messageId: pending.id }])
  })
})

describe('Woo work MCP tools', () => {
  it('binds discovery and calls to the authenticated active Woo turn', async () => {
    const { db, ref, executor, caller, tools, isActive } = fixture()
    const app = new Hono()
    const credentials = new TurnMcpCredentials()
    configureDaemonMiddleware(app, 'daemon-test-token', credentials)
    registerWooActionRoutes(app, {
      db,
      planner: { store: new PlanStore(db), changed: vi.fn() },
      wooTools: tools,
      canUseTurnConversation: isActive
    })
    const controller = new AbortController()
    const wooToken = credentials.issue(caller, false, controller.signal)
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
        args,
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
          connection: { baseUrl: 'http://localhost', token: wooToken, mode: 'agent_turn' },
          fetchImpl: async (url, init) => app.request(String(url), init)
        }
      )
      return { code, stdout, stderr }
    }
    const scheduled = await cli(
      ['reminder', 'create', '--stdin'],
      JSON.stringify({ title: 'Demo', dueAt: 9000, operationKey: 'demo' })
    )
    expect(scheduled.code).toBe(0)
    const reminder = JSON.parse(scheduled.stdout)
    expect((await cli(['reminder', 'pause', reminder.id, '--revision', '1'])).code).toBe(0)
    expect((await cli(['reminder', 'cancel', reminder.id, '--revision', '1'])).code).not.toBe(0)
    expect((await post('/api/woo/plans/reminder/list', otherToken, {})).status).toBe(403)
    const brief = await cli(['woo', 'list', '--brief'])
    expect(brief.code).toBe(0)
    expect(brief.stdout).toContain('woo_search_work')
    expect(brief.stdout).not.toContain('inputSchema')
    const detail = await cli(['woo', 'list', 'work', 'search'])
    expect(JSON.parse(detail.stdout)).toMatchObject({
      tools: [{ name: 'woo_search_work', inputSchema: expect.any(Object) }]
    })
    const search = await cli(['work', 'search', '--stdin'], '{"query":"Release","limit":5}')
    expect(search.code).toBe(0)
    expect(search.stdout).toContain('threads')
    const denied = await cli(['woo', 'reply'])
    expect(denied.code).not.toBe(0)
    expect(denied.stderr).toContain('Action unavailable')
    const viaFlags = await cli(['work', 'search', '--query', 'Release', '--limit', '5'])
    expect(viaFlags.stdout).toEqual(search.stdout)
    const overview = await cli(['work', 'overview', '--limit', '1'])
    expect(JSON.parse(overview.stdout)).toMatchObject({
      totals: { projects: 2, threads: 2 },
      nextOffset: 1
    })
    db.prepare("UPDATE agents SET scope_summary='Release automation' WHERE id=?").run(executor.id)
    const matches = await cli([
      'agent',
      'match',
      '--query',
      'release automation',
      '--project',
      ref.projectId
    ])
    expect(JSON.parse(matches.stdout)).toMatchObject({
      agents: [{ agentId: executor.id, matchedTerms: ['release', 'automation'] }]
    })
    expect(JSON.parse((await cli(['woo', 'dispatches'])).stdout)).toEqual({
      dispatches: [],
      nextOffset: null
    })
    expect(
      (await post('/api/woo/dispatches/cancel', otherToken, { messageId: 'unknown' })).status
    ).toBe(403)
    const dispatched = await cli(
      ['woo', 'dispatch', '--stdin'],
      JSON.stringify({
        link: formatThreadLink(ref.projectId, ref.threadId),
        revision: getWooDispatchTarget(db, ref)!.revision,
        text: 'Check release',
        operationKey: 'check'
      })
    )
    const { messageId } = JSON.parse(dispatched.stdout)
    const pending = await cli(['woo', 'dispatches', '--status', 'queued', '--thread', ref.threadId])
    expect(JSON.parse(pending.stdout)).toMatchObject({ dispatches: [{ messageId }] })
    const cancelled = await cli(['woo', 'cancel', '--message', messageId])
    expect(JSON.parse(cancelled.stdout)).toMatchObject({ handoffStatus: 'cancelled' })
    const wooCall = { caller, query: 'Release' }
    expect((await post('/api/woo/work/search', otherToken, wooCall)).status).toBe(400)
    const rejected = await post('/api/woo/work/search', otherToken, {})
    expect(rejected.status).toBe(403)
    const found = await post('/api/woo/actions/list', wooToken, {})
    expect(await found.json()).toMatchObject({
      tools: expect.arrayContaining([expect.objectContaining({ name: 'woo_search_work' })])
    })
    const allowed = await post('/api/woo/work/search', wooToken, {
      query: 'Release'
    })
    expect(await allowed.json()).toHaveProperty('threads')
    isActive.mockReturnValue(false)
    expect(JSON.parse((await cli(['woo', 'list', 'work', 'search'])).stdout)).toEqual({ tools: [] })
    const expired = await post('/api/woo/actions/list', wooToken, {})
    expect(await expired.json()).toEqual({ tools: [] })
  })

  it('filters activity and ranks only available project members without accessing private memory', async () => {
    const { db, ref, secondary, caller, tools, executor, alpha, beta } = fixture()
    const read = async (name: string, args: object) =>
      JSON.parse((await tools.call(caller, name, args)).content[0]!.text)
    db.prepare("UPDATE threads SET status='paused_guard',updated_at=100 WHERE id=?").run(
      ref.threadId
    )
    expect(await read('woo_work_overview', { status: 'paused_guard', since: 100 })).toMatchObject({
      totals: { projects: 1, threads: 1, pausedGuard: 1 },
      threads: [{ threadId: ref.threadId }]
    })
    expect(await read('woo_work_overview', { status: 'paused_guard', since: 101 })).toMatchObject({
      threads: []
    })
    db.prepare('UPDATE threads SET hidden=1 WHERE id=?').run(secondary.id)
    expect(await read('woo_work_overview', {})).toMatchObject({ totals: { threads: 1 } })
    db.prepare("UPDATE agents SET scope_summary='deploy' WHERE id IN (?,?)").run(
      alpha.manager.id,
      beta.manager.id
    )
    db.prepare("UPDATE agents SET scope_summary='deploy testing' WHERE id=?").run(executor.id)
    expect(await read('woo_match_agents', { query: 'deploy testing', limit: 1 })).toMatchObject({
      agents: [{ agentId: executor.id }],
      nextOffset: 1
    })
    db.prepare('UPDATE agents SET archived_at=1 WHERE id=?').run(executor.id)
    db.prepare('UPDATE projects SET archived_at=1 WHERE id=?').run(beta.project.id)
    expect(await read('woo_match_agents', { query: 'deploy' })).toMatchObject({
      agents: [{ agentId: alpha.manager.id, manager: true }]
    })
  })

  it('cancels only the requested unstarted dispatch and leaves its siblings intact', async () => {
    const { db, ref, caller, tools, link, onHandoffUpdated } = fixture()
    const read = async (name: string, args: object) =>
      JSON.parse((await tools.call(caller, name, args)).content[0]!.text)
    const send = (key: string) =>
      read('woo_dispatch_work', {
        link,
        revision: getWooDispatchTarget(db, ref)!.revision,
        text: 'Review release ' + key,
        operationKey: key
      })
    const first = await send('one')
    const second = await send('two')
    const third = await send('three')
    db.prepare(`UPDATE woo_work_operations SET result_json=json_set(result_json,'$.group',json('{"status":"failed","route":{}}'))
      WHERE kind='dispatch' AND json_extract(result_json,'$.messageId')=?`).run(first.messageId)
    const cancel = (messageId: string) => read('woo_cancel_dispatch', { messageId })
    expect(await read('woo_list_dispatches', { ...ref, status: 'queued', limit: 2 })).toMatchObject(
      { nextOffset: 2 }
    )
    expect(await read('woo_list_dispatches', { requestId: 'unknown' })).toMatchObject({
      dispatches: []
    })
    onHandoffUpdated.mockClear()
    expect(await cancel(first.messageId)).toMatchObject({ handoffStatus: 'cancelled' })
    expect(await cancel(first.messageId)).toMatchObject({ handoffStatus: 'cancelled' })
    expect(await read('woo_retry_group_sync', { messageId: first.messageId })).toMatchObject({
      groupSync: 'blocked'
    })
    expect(onHandoffUpdated).toHaveBeenCalledTimes(1)
    setHandoffStatus(db, second.handoffId, 'pending_confirm')
    expect(await cancel(second.messageId)).toMatchObject({ handoffStatus: 'cancelled' })
    setHandoffStatus(db, third.handoffId, 'dispatched')
    expect(
      await tools.call(caller, 'woo_cancel_dispatch', { messageId: third.messageId })
    ).toMatchObject({ isError: true })
    expect(
      await tools.call(caller, 'woo_cancel_dispatch', { messageId: caller.sourceMessageId })
    ).toMatchObject({ isError: true })
    expect(
      await read('woo_list_dispatches', { agentId: third.agentId, status: 'dispatched' })
    ).toMatchObject({
      dispatches: [{ messageId: third.messageId, preview: expect.stringContaining('three') }],
      nextOffset: null
    })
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
      const outcome = await tools.call(caller, 'woo_dispatch_work', {
        link,
        revision: getWooDispatchTarget(db, ref)!.revision,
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
      expect(adapter.mock.calls[0]?.[0].prompt).toContain('[Task from "Woo"]')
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

  it('rejects a regular agent and a Woo turn after it ends', async () => {
    const { caller, tools, executor, isActive } = fixture()
    expect(
      await tools.call({ ...caller, agentId: executor.id }, 'woo_search_work', {})
    ).toMatchObject({ isError: true })
    isActive.mockReturnValue(false)
    expect(await tools.call(caller, 'woo_search_work', {})).toMatchObject({ isError: true })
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
    const inspected = getWooDispatchTarget(db, ref)!
    expect(inspected.recipient?.hasSession).toBe(true)
    const input = {
      link,
      revision: inspected.revision,
      operationKey: 'move-release',
      text: `Move the release to Friday. Ask @${alpha.manager.name} for context if needed.`,
      replyTo: source.id
    }
    const post = () => tools.call(caller, 'woo_dispatch_work', input)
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
      senderAgentId: WOO_AGENT_ID,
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
    const receipt = await tools.call(caller, 'woo_read_dispatch_receipt', {
      messageId: sent.messageId
    })
    expect(JSON.parse(receipt.content[0]!.text).replies).toEqual([{ messageId: reply.id }])
    setHandoffStatus(db, sent.handoffId, 'dispatched')
    recoverWooWorkDispatches(db)
    expect(JSON.parse((await post()).content[0]!.text)).toMatchObject({
      messageId: sent.messageId,
      handoffStatus: 'queued'
    })
    expect(onMessagePublished).toHaveBeenCalledOnce()
  })

  it('blocks a group binding added after inspection without publishing', async () => {
    const { db, ref, link, caller, tools, onMessagePublished, onPublicDeliveriesCommitted } =
      fixture()
    const { revision } = getWooDispatchTarget(db, ref)!
    bindGroup(db, ref)
    const outcome = await tools.call(caller, 'woo_dispatch_work', {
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
      tools.call(caller, 'woo_create_work_project', open),
      tools.call(caller, 'woo_create_work_project', open)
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
      (await tools.call(caller, 'woo_ensure_work_team', ensure)).content[0]!.text
    )
    const retryTeam = JSON.parse(
      (await tools.call(caller, 'woo_ensure_work_team', ensure)).content[0]!.text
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
      (await tools.call(caller, 'woo_create_work_thread', thread)).content[0]!.text
    )
    const retryThread = JSON.parse(
      (await tools.call(caller, 'woo_create_work_thread', thread)).content[0]!.text
    )
    expect(retryThread).toMatchObject({ threadId: firstThread.threadId, reused: true })
    db.prepare('DELETE FROM threads WHERE id = ?').run(firstThread.threadId)
    expect(await tools.call(caller, 'woo_create_work_thread', thread)).toMatchObject({
      isError: true
    })
  })
})

describe('Woo project directory recovery', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'retains one follow-up for a real permission failure and resumes the original creation once',
    async () => {
      const env = fixture()
      const { db, caller, tools, request, repository, projectRoot } = env
      await mkdir(projectRoot, { mode: 0o500 })
      const followUps = new PlanStore(db)
      followUps.create(
        WooPlanCreate.parse({
          kind: 'follow_up',
          title: 'Unrelated work',
          operationKey: 'unrelated'
        }),
        'owner',
        null
      )
      const input = { name: 'Launch', operationKey: 'launch' }
      const attempt = () => tools.call(caller, 'woo_create_work_project', input)
      try {
        const outcomes = await Promise.all([attempt(), attempt()])
        for (const outcome of outcomes) {
          expect(JSON.parse(outcome.content[0]!.text)).toMatchObject({
            status: 'blocked',
            requestId: request.id,
            operationKey: input.operationKey,
            code: 'EACCES',
            followUpSaved: true,
            recovery: expect.stringContaining('Settings → Woo Agent')
          })
        }
        expect(await readdir(projectRoot)).toEqual([])
        expect(repository.listProjects().find(({ name }) => name === input.name)).toBeUndefined()
        expect(followUps.list().filter((x) => x.title === 'Create project: Launch')).toMatchObject([
          { sourceMessageId: request.id }
        ])
        expect(
          db
            .prepare(
              "SELECT result_json FROM woo_work_operations WHERE request_id = ? AND kind = 'project'"
            )
            .get(request.id)
        ).toMatchObject({ result_json: null })
      } finally {
        await chmod(projectRoot, 0o700)
      }

      const resumeCaller = sendProjectResumeTurn(env)
      const resume = () =>
        tools.call(resumeCaller, 'woo_create_work_project', {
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
      expect(followUps.list()).toMatchObject([{ title: 'Unrelated work' }])
    }
  )

  it('uses a changed default only when the owner resumes a blocked operation', async () => {
    const env = fixture()
    const { caller, tools, projectRoot, request, repository, setProjectDirectory } = env
    await writeFile(projectRoot, 'Existing file')
    const input = { name: 'New site', operationKey: 'site' }
    const blocked = await tools.call(caller, 'woo_create_work_project', input)
    expect(JSON.parse(blocked.content[0]!.text)).toMatchObject({
      status: 'blocked',
      followUpSaved: true,
      reason: expect.stringMatching(/directory|file/)
    })
    const newRoot = join(dirname(projectRoot), 'new-projects')
    setProjectDirectory(newRoot)
    await expect(stat(newRoot)).rejects.toMatchObject({ code: 'ENOENT' })
    const resumeCaller = sendProjectResumeTurn(env)
    const recovered = await tools.call(resumeCaller, 'woo_create_work_project', {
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
  db.prepare("UPDATE woo_turns SET state = 'finished' WHERE response_message_id = ?").run(
    caller.sourceMessageId
  )
  const user = message({
    threadId: WOO_THREAD_ID,
    content: 'The directory is fixed. Resume the project.'
  })
  const turn = message({
    threadId: WOO_THREAD_ID,
    senderType: 'agent',
    senderAgentId: WOO_AGENT_ID,
    content: '',
    status: 'streaming',
    turnAnchor: true
  })
  db.prepare(`INSERT INTO woo_turns (id, request_message_id, response_message_id, state)
    VALUES (?, ?, ?, 'running')`).run(randomUUID(), user.id, turn.id)
  return { ...caller, sourceMessageId: turn.id }
}

describe('Woo group dispatch', () => {
  it('publishes as Woo, records rejection separately, and retries only the original topic card', async () => {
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
        await tools.call(caller, 'woo_dispatch_work', {
          link,
          revision: getWooDispatchTarget(db, ref)!.revision,
          operationKey: 'original',
          text: 'Release on Wednesday.'
        })
      ).content[0]!.text
    )
    onMessagePublished.mockClear()
    const redirectRequest = message({ threadId: WOO_THREAD_ID })
    const redirectTurn = message({
      threadId: WOO_THREAD_ID,
      senderType: 'agent',
      senderAgentId: WOO_AGENT_ID,
      status: 'streaming',
      turnAnchor: true,
      content: ''
    })
    db.prepare(`INSERT INTO woo_turns (id, request_message_id, response_message_id, state)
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
      (await tools.call(caller, 'woo_inspect_destination', { link })).content[0]!.text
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
      (await tools.call(redirectCaller, 'woo_dispatch_work', input)).content[0]!.text
    )
    expect(published).toMatchObject({
      local: 'published',
      groupSync: 'failed',
      groupBindingId: 'group'
    })
    expect(onMessagePublished).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id: published.messageId,
        senderAgentId: WOO_AGENT_ID
      })
    )
    expect(
      JSON.parse(
        (
          await tools.call(redirectCaller, 'woo_read_dispatch_receipt', {
            messageId: original.messageId
          })
        ).content[0]!.text
      )
    ).toMatchObject({
      handoffStatus: 'cancelled',
      supersededByRequestId: redirectRequest.id
    })
    const retry = () =>
      tools.call(redirectCaller, 'woo_retry_group_sync', { messageId: published.messageId })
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
      header: { title: { content: 'Woo' } },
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
    db.prepare(`UPDATE woo_work_operations SET result_json =
      json_remove(json_set(result_json, '$.group.status', 'sending'), '$.group.externalMessageId')
      WHERE kind = 'dispatch' AND json_extract(result_json, '$.messageId') = ?`).run(
      published.messageId
    )
    recoverWooWorkDispatches(db)
    expect(await retry()).toMatchObject({ content: first.content })
    expect(await tools.call(redirectCaller, 'woo_dispatch_work', input)).toMatchObject({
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
      revision: getWooDispatchTarget(db, ref)!.revision,
      groupBindingId: 'group',
      confidential: false,
      operationKey: 'redirect',
      text: 'Public release date'
    })
    const dispatch = (options = {}) =>
      tools.call(caller, 'woo_dispatch_work', { ...input(), ...options })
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
    const initial = await tools.call(caller, 'woo_dispatch_work', {
      link,
      revision: getWooDispatchTarget(db, ref)!.revision,
      groupBindingId: 'group',
      confidential: false,
      operationKey: 'redirect',
      text: 'Public release date'
    })
    const receipt = JSON.parse(initial.content[0]!.text)
    expect(receipt).toMatchObject({ local: 'published', groupSync: 'uncertain' })
    recoverWooWorkDispatches(db)
    expect(
      await tools.call(caller, 'woo_retry_group_sync', { messageId: receipt.messageId })
    ).toEqual(initial)
    expect(requestJson).toHaveBeenCalledTimes(2)
  })
})

it('restricts private checks to a due linked teammate and keeps owner content out of the question', async () => {
  const { db, ref, executor, request } = fixture()
  const store = new PlanStore(db, () => 200)
  const item = store.create(
    WooPlanCreate.parse({
      ...ref,
      agentId: executor.id,
      title: 'Private details',
      kind: 'follow_up',
      operationKey: 'review',
      nextCheckAt: 100
    }),
    'owner',
    request.id
  )
  const ask = vi.fn(() => ({ id: 'exchange' }))
  const check = (revision: number) =>
    runPatrolAction(
      { store } as PatrolActions,
      { ask } as unknown as PrivateInquiryService,
      'patrol',
      'patrol',
      'woo_check_progress',
      { id: item.id, revision }
    )
  await expect(check(1)).resolves.toMatchObject({ status: 'waiting' })
  expect(ask).toHaveBeenCalledWith(
    expect.objectContaining({ recipientAgentId: executor.id, sourceThreadIds: [ref.threadId] })
  )
  expect(JSON.stringify(ask.mock.calls)).not.toContain(item.title)
  await expect(check(2)).rejects.toThrow()
  expect(ask).toHaveBeenCalledTimes(1)
})

it('keeps a commitment open when results are stale, contradicted or unquoted', async () => {
  const { db, ref, executor, request, message, alpha, link } = fixture()
  const store = new PlanStore(db, () => 200)
  const item = store.create(
    WooPlanCreate.parse({
      ...ref,
      agentId: executor.id,
      title: 'Release',
      description: 'Migration tests must pass',
      kind: 'follow_up',
      operationKey: 'release-review'
    }),
    'owner',
    request.id
  )
  const report = (content: string, createdAt: number) =>
    message({ senderType: 'agent', senderAgentId: executor.id, content, createdAt })
  const close = (completionMessageId: string, completionQuote?: string) =>
    runPatrolAction({ store } as PatrolActions, undefined, 'patrol', 'turn', 'woo_track_progress', {
      id: item.id,
      revision: 1,
      progress: 'Verified',
      nextCheckAt: 100000,
      completionMessageId,
      completionQuote
    })
  const stale = report('Tests passed', 120)
  await expect(close(stale.id, 'Tests passed')).rejects.toThrow(/Quote/)
  const candidate = report('Tests passed', 230)
  await expect(close(candidate.id)).rejects.toThrow(/Quote/)
  await expect(close(candidate.id, 'invented evidence')).rejects.toThrow(/Quote/)
  message({ content: 'Upgrade failed', createdAt: 240 })
  await expect(close(candidate.id, 'Tests passed')).rejects.toThrow(/Quote/)
  expect(store.get(item.id).status).toBe('active')
  const other = message({
    senderType: 'agent',
    senderAgentId: alpha.manager.id,
    createdAt: 250,
    content: 'Tests passed' + '.'.repeat(400) + ' except the upgrade suite'
  })
  const [source] = reportEvidence(db, [
    {
      id: 'review',
      projectId: ref.projectId,
      threadLink: link,
      facts: 'Compilation complete',
      impact: 'Ready for review',
      receivedAt: 250
    }
  ])
  expect(source).toMatchObject(ref)
  expect(source?.messages.at(-1)).toMatchObject({
    ref: other.id,
    agentId: alpha.manager.id,
    truncated: true
  })
  await expect(close(other.id, 'Tests passed')).rejects.toThrow(/Quote/)
  const verified = report('Upgrade rerun passed on both fixtures', 260)
  await expect(close(verified.id, 'passed on both fixtures')).resolves.toMatchObject({
    status: 'completed'
  })
})

it('collapses formatting retries and rejects direct or archived lead sources', async () => {
  const { db, ref, alpha, request, link, message } = fixture()
  const report = vi
    .fn<(report: { id: string }) => Promise<'accepted'>>()
    .mockResolvedValue('accepted')
  const submit = (threadId: string, facts: string) =>
    handleWooReport(
      db,
      { report },
      {
        projectId: ref.projectId,
        threadId,
        agentId: alpha.manager.id,
        sourceMessageId: request.id
      },
      { threadLink: link, facts, impact: 'Release blocked' }
    )
  await submit(ref.threadId, 'Build failed')
  await submit(ref.threadId, 'Build  failed')
  await submit(ref.threadId, 'Build recovered')
  expect(report.mock.calls[0]![0].id).toEqual(report.mock.calls[1]![0].id)
  expect(report.mock.calls[2]![0].id).not.toEqual(report.mock.calls[1]![0].id)
  expect((await submit(alpha.thread.id, 'Private')).isError).toBe(true)
  const after = getWooWorkUpperBound(db)
  message()
  db.prepare("UPDATE threads SET status='archived' WHERE id=?").run(ref.threadId)
  expect((await submit(ref.threadId, 'Archived')).isError).toBe(true)
  expect(report).toHaveBeenCalledTimes(3)
  expect(
    readWooWorkChanges(db, { after, through: getWooWorkUpperBound(db), limit: 5 }).changes
  ).toEqual([])
})

it('grounds briefings in linked evidence and cancels delivery if the project is archived during generation', async () => {
  const { db, ref, link, executor, message } = fixture()
  const store = new PlanStore(db, () => 5000)
  const create = (kind: 'briefing' | 'follow_up') =>
    store.create(
      WooPlanCreate.parse({
        kind,
        title: 'Release',
        operationKey: kind,
        dueAt: 100,
        projectId: ref.projectId,
        ...(kind === 'follow_up' ? { threadId: ref.threadId, agentId: executor.id } : {})
      }),
      'owner',
      null
    )
  const item = create('briefing')
  create('follow_up')
  message({
    senderType: 'agent',
    senderAgentId: executor.id,
    content: 'Ready' + '.'.repeat(400) + ' except for signing',
    createdAt: 5100
  })
  const snapshot = briefingPreview(store, item)
  expect(snapshot.followUps).toMatchObject([{ link }])
  expect(snapshot.threads.find((x) => x.link === link)?.messages).toContainEqual(
    expect.objectContaining({ agentId: executor.id, truncated: true })
  )
  const runInternal = vi.fn(async () => {
    db.prepare('UPDATE projects SET archived_at=5001 WHERE id=?').run(ref.projectId)
    return { status: 'done', messageId: 'test', text: 'Stale digest' }
  })
  const send = vi.fn()
  const service = new BriefingService(store, { runInternal }, send)
  service.start()
  try {
    await service.tick()
    await service.tick()
    expect(send).not.toHaveBeenCalled()
    expect(runInternal).toHaveBeenCalledTimes(1)
    expect(store.get(item.id).status).toBe('active')
    db.prepare('UPDATE projects SET archived_at=NULL WHERE id=?').run(ref.projectId)
    runInternal.mockResolvedValueOnce({
      status: 'done',
      messageId: 'restored',
      text: 'Current digest'
    })
    await service.tick()
    expect(runInternal).toHaveBeenCalledTimes(2)
    expect(store.get(item.id).status).toBe('completed')
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    service.stop()
  }
})
