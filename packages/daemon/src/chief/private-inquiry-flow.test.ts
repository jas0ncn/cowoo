import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import { Hono } from 'hono'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { configureDaemonMiddleware } from '../server/daemon-route-helpers.js'
import { registerChiefActionRoutes } from '../server/daemon-chief-action-routes.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { createPrivateInquiryMcpTools } from '../mcp/private-inquiry-mcp-tools.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ChiefSessionService } from './chief-session.js'
import { CHIEF_STORAGE_PROJECT_ID } from './chief-identity.js'
import { PrivateInquiryService } from './private-inquiry-service.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-private-flow-'))
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const database = new CowooDatabase(paths.dbFile)
  const { db } = database
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(db, paths, memoryStore)
  const web = repository.createProjectWithManager({
    name: 'Web',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const publicThread = repository.createThread({ projectId: web.project.id, title: 'Launch' })
  const events: unknown[] = []
  const broadcast = (event: unknown) => events.push(event)
  let service!: PrivateInquiryService
  const runner = new ThreadTurnRunner({
    db,
    paths,
    repository,
    memoryStore,
    broadcast,
    getDaemonUrl: () => 'http://127.0.0.1:1',
    daemonToken: 't',
    turnMcpCredentials: new TurnMcpCredentials(),
    isPrivateInquiryThread: (id) => service.store.isPrivateThread(id),
    onTurnFinished: (...args) => service.turnFinished(...args)
  })
  const chief = new ChiefSessionService(db, paths, runner, broadcast, () => ({
    engine: null,
    model: null,
    permissionMode: 'ask',
    reasoning: null
  }))
  service = new PrivateInquiryService({
    db,
    repository,
    runner,
    broadcast,
    enqueueChiefReply: (t, r, q) => chief.enqueuePrivateReply(t, r, q)
  })
  const request = createUserMessage(CHIEF_THREAD_ID, CHIEF_AGENT_ID, 'Can the Web launch slip?')
  insertMessageRow(db, request)
  cleanups.push(async () => {
    await runner.stop()
    database.close()
    rmSync(root, { force: true, recursive: true })
  })
  return { db, web, publicThread, service, request, events, chief }
}

const chiefRows = (db: CowooDatabase['db']) =>
  db
    .prepare(
      'SELECT source_thread_id, source_message_id FROM chief_turns WHERE source_message_id IS NOT NULL'
    )
    .all()

describe('private inquiry flow', () => {
  it('runs an isolated recipient turn, returns the answer as an internal event and reuses the session', async () => {
    const { db, web, publicThread, service, request } = setup()
    const inputs: AgentTurnInput[] = []
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
      inputs.push(input)
      const caller = input.mcpServers![0]!.env!
      yield { type: 'session_init', nativeSessionId: 'native-1' }
      service.reply(
        caller['COWOO_THREAD_ID']!,
        caller['COWOO_AGENT_ID']!,
        `answer ${inputs.length}`
      )
    })
    const publicBefore = db
      .prepare('SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?')
      .get(publicThread.id)
    const ask = (key: string, text: string) =>
      service.ask({
        originKey: request.id,
        requestMessageId: request.id,
        projectId: web.project.id,
        recipientAgentId: web.manager.id,
        content: text,
        sourceThreadIds: [publicThread.id],
        idempotencyKey: key
      })
    const first = ask('a', 'Is the date at risk?')
    await vi.waitFor(() => expect(chiefRows(db)).toHaveLength(1))
    expect(inputs[0]!.prompt).toContain('Is the date at risk?')
    expect(inputs[0]!.prompt).not.toContain('Can the Web launch slip?')
    expect(inputs[0]!.resumeHandle).toBeUndefined()
    expect(inputs[0]!.workspaceMountPaths).toEqual([])
    expect(inputs[0]!.cwd).toContain(first.threadId)
    expect(inputs[0]!.mcpServers?.map((server) => server.name)).toEqual(['cowoo'])

    const followUp = ask('b', 'And the beta?')
    expect(followUp.threadId).toBe(first.threadId)
    await vi.waitFor(() => expect(inputs).toHaveLength(2))
    expect(inputs[1]!.resumeHandle?.nativeSessionId).toBe('native-1')
    await vi.waitFor(() => expect(chiefRows(db)).toHaveLength(2))
    expect(inputs[1]!.permissionMode).toBe('ask')

    // Public thread untouched; replies live only in the hidden session.
    expect(
      db.prepare('SELECT COUNT(*) AS n FROM messages WHERE thread_id = ?').get(publicThread.id)
    ).toEqual(publicBefore)
    expect(
      chiefRows(db).every(
        (r) => (r as { source_thread_id: string }).source_thread_id === first.threadId
      )
    ).toBe(true)
    expect(
      db
        .prepare('SELECT COUNT(*) AS n FROM thread_agent_sessions WHERE thread_id = ?')
        .get(first.threadId)
    ).toEqual({ n: 1 })
  })

  it('exposes a different recipient or matter as a new session', async () => {
    const { db, web, service, request } = setup()
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* () {
      yield { type: 'message_delta', text: '' }
      await new Promise(() => undefined)
    })
    void db
    const base = {
      projectId: web.project.id,
      recipientAgentId: web.manager.id,
      content: 'q',
      requestMessageId: request.id
    }
    const a = service.ask({ ...base, originKey: request.id, idempotencyKey: '1' })
    const b = service.ask({ ...base, originKey: 'other-matter', idempotencyKey: '2' })
    expect(b.threadId).not.toBe(a.threadId)
  })

  it('cancellation aborts the recipient and a late answer never reaches Chief', async () => {
    const { db, web, service, request } = setup()
    let reply: (() => void) | undefined
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* (input) {
      yield { type: 'message_delta', text: '' }
      const caller = input.mcpServers![0]!.env!
      reply = () => {
        try {
          service.reply(caller['COWOO_THREAD_ID']!, caller['COWOO_AGENT_ID']!, 'too late')
        } catch {
          /* closed inquiry is the expected outcome */
        }
      }
      await new Promise<void>((resolve) =>
        input.signal.addEventListener('abort', () => resolve(), { once: true })
      )
    })
    const exchange = service.ask({
      originKey: request.id,
      requestMessageId: request.id,
      projectId: web.project.id,
      recipientAgentId: web.manager.id,
      content: 'q',
      idempotencyKey: 'x'
    })
    await vi.waitFor(() => expect(reply).toBeDefined())
    service.cancel(exchange.coordinationId, 'cancelled')
    reply!()
    expect(chiefRows(db)).toEqual([])
    expect(service.store.listUndeliveredReplies()).toEqual([])
    await vi.waitFor(() =>
      expect(db.prepare('SELECT state FROM chief_private_exchanges').get()).toEqual({
        state: 'cancelled'
      })
    )
    expect(() =>
      service.ask({
        originKey: request.id,
        projectId: web.project.id,
        recipientAgentId: web.manager.id,
        content: 'again',
        idempotencyKey: 'y'
      })
    ).toThrow(/no longer active/)
  })

  it('prefers the original public thread when its audience is local-only', () => {
    const { db, web, publicThread, service, request } = setup()
    const turnId = randomUUID()
    insertMessageRow(db, {
      ...createUserMessage(CHIEF_THREAD_ID, CHIEF_AGENT_ID, 'x'),
      id: turnId,
      senderType: 'agent',
      senderAgentId: CHIEF_AGENT_ID,
      status: 'streaming',
      completedAt: null,
      turnAnchor: false
    })
    db.prepare(
      `INSERT INTO chief_turns (id, request_message_id, response_message_id, state) VALUES (?, ?, ?, 'running')`
    ).run(randomUUID(), request.id, turnId)
    const tools = createPrivateInquiryMcpTools(service)
    const caller = {
      projectId: CHIEF_STORAGE_PROJECT_ID,
      threadId: CHIEF_THREAD_ID,
      agentId: CHIEF_AGENT_ID,
      sourceMessageId: turnId
    }
    const args = {
      projectId: web.project.id,
      recipientAgentId: web.manager.id,
      question: 'q',
      sourceThreadIds: [publicThread.id],
      operationKey: 'k'
    }
    const local = tools.chiefCall(caller, 'chief_ask_private', args)
    expect(local.isError).toBe(true)
    expect(local.content[0]!.text).toMatch(/chief_dispatch_work/)
    db.exec(`INSERT INTO connector_bots (id, provider, scope, external_app_id, secret_ciphertext, created_at, updated_at)
      VALUES ('b', 'feishu', 'global', 'app', 'x', 1, 1)`)
    db.prepare(`INSERT INTO connector_channel_bindings
      (id, provider, scope, project_id, thread_id, external_chat_id, chat_mode, group_name, creating_bot_id, status, created_at, updated_at)
      VALUES ('g', 'feishu', 'thread', ?, ?, 'chat', 'chat', 'Customers', 'b', 'active', 1, 1)`).run(
      web.project.id,
      publicThread.id
    )
    expect(
      tools.chiefCall(caller, 'chief_ask_private', { ...args, operationKey: 'k2' }).isError
    ).toBeUndefined()
  })

  it('a confidential matter is never asked and Chief tools bind to the owner request', () => {
    const { db, web, service, request } = setup()
    const turnId = randomUUID()
    insertMessageRow(db, {
      ...createUserMessage(CHIEF_THREAD_ID, CHIEF_AGENT_ID, 'x'),
      id: turnId,
      senderType: 'agent',
      senderAgentId: CHIEF_AGENT_ID,
      status: 'streaming',
      completedAt: null,
      turnAnchor: false
    })
    db.prepare(
      `INSERT INTO chief_turns (id, request_message_id, response_message_id, state) VALUES (?, ?, ?, 'running')`
    ).run(randomUUID(), request.id, turnId)
    const tools = createPrivateInquiryMcpTools(service)
    const caller = {
      projectId: CHIEF_STORAGE_PROJECT_ID,
      threadId: CHIEF_THREAD_ID,
      agentId: CHIEF_AGENT_ID,
      sourceMessageId: turnId
    }
    expect(tools.chiefCall(caller, 'chief_mark_confidential', {}).isError).toBeUndefined()
    const args = {
      projectId: web.project.id,
      recipientAgentId: web.manager.id,
      question: 'Is it late?',
      operationKey: 'k'
    }
    const result = tools.chiefCall(caller, 'chief_ask_private', args)
    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toMatch(/only for the user/)

    const followUp = createUserMessage(CHIEF_THREAD_ID, CHIEF_AGENT_ID, 'What about this?')
    insertMessageRow(db, { ...followUp, replyToMessageId: request.id })
    db.prepare('UPDATE chief_turns SET request_message_id = ? WHERE response_message_id = ?').run(
      followUp.id,
      turnId
    )
    const quotedResult = tools.chiefCall(caller, 'chief_ask_private', args)

    expect(quotedResult.isError).toBe(true)
    expect(quotedResult.content[0]!.text).toMatch(/only for the user/)
    expect(db.prepare('SELECT COUNT(*) AS n FROM chief_private_sessions').get()).toEqual({ n: 0 })
  })

  it('serves reply tools only to the recipient inside its private session', async () => {
    const { db, web, publicThread, service, request } = setup()
    vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(async function* () {
      yield { type: 'message_delta', text: '' }
      await new Promise(() => undefined)
    })
    const exchange = service.ask({
      originKey: request.id,
      projectId: web.project.id,
      recipientAgentId: web.manager.id,
      content: 'q',
      idempotencyKey: 'r'
    })
    const app = new Hono()
    const credentials = new TurnMcpCredentials()
    configureDaemonMiddleware(app, 'daemon-test-token', credentials)
    registerChiefActionRoutes(app, {
      db,
      privateInquiries: service,
      canUseTurnConversation: () => true
    })
    const abort = new AbortController()
    const post = (path: string, caller: object, body: object) => {
      const token = credentials.issue(caller as never, false, abort.signal)
      return app.request(path, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    }
    const recipient = {
      projectId: web.project.id,
      threadId: exchange.threadId,
      agentId: web.manager.id,
      sourceMessageId: 'm1'
    }
    const tools = (await (await post('/api/chief/actions/list', recipient, {})).json()) as {
      tools: { name: string }[]
    }
    expect(tools.tools.map((t) => t.name).toSorted()).toEqual([
      'read_source_thread',
      'reply_to_chief'
    ])
    const publish = await (
      await post('/api/chief/actions/call', recipient, {
        name: 'send_message',
        arguments: { text: 'leak' }
      })
    ).json()
    expect(publish).toMatchObject({ isError: true })
    const outside = await (
      await post('/api/chief/actions/call', recipient, {
        name: 'read_source_thread',
        arguments: { threadId: exchange.threadId }
      })
    ).json()
    expect(outside).toMatchObject({ isError: true })
    const allowed = await (
      await post('/api/chief/actions/call', recipient, {
        name: 'read_source_thread',
        arguments: { threadId: publicThread.id }
      })
    ).json()
    expect(allowed).toMatchObject({ isError: true }) // not whitelisted in this ask
    // The same tools do not exist for a regular thread.
    const regular = { ...recipient, threadId: publicThread.id }
    const regularCall = await (
      await post('/api/chief/actions/call', regular, {
        name: 'reply_to_chief',
        arguments: { text: 'x' }
      })
    ).json()
    expect(JSON.stringify(regularCall)).not.toContain('delivered')
  })
})
