import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import { TelegramClient } from '@cowoo/connector'
import {
  DaemonWsEventSchema,
  TelegramConnectorOverviewSchema,
  TelegramDeliveriesResponseSchema,
  TelegramOverviewResponseSchema,
  TelegramStartBindingResponseSchema,
  TelegramStartPairingResponseSchema,
  WOO_THREAD_ID,
  formatThreadLink,
  type DaemonWsEvent,
  type TelegramDelivery
} from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import {
  MockTelegramApi,
  type MockTelegramChat
} from '../../../connector/src/providers/telegram/mock-telegram-api.test-fixture.js'
import { ConnectorSecretStore } from '../connectors/connector-secret-store.js'
import { TelegramRequestStore } from '../connectors/telegram/telegram-request-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import { startDaemonServer, type RunningDaemon } from './daemon-http-server.js'

const apiPath = '/api/connectors/telegram'
const wooTelegramId = 100001
const agentTelegramId = 100002
const owner = { id: 50001, is_bot: false, first_name: 'Owner' }
const guest = { id: 50002, is_bot: false, first_name: 'Guest' }
const secondGuest = { id: 50003, is_bot: false, first_name: 'Other Guest' }
const group: MockTelegramChat = { id: -100503, type: 'group', title: 'Project Group' }
const forum: MockTelegramChat = {
  id: -100504,
  type: 'supergroup',
  title: 'Project Forum',
  is_forum: true
}
const ownerChat: MockTelegramChat = { id: owner.id, type: 'private' }
const typeTopic = { is_topic_message: true } as const
const wooMention = '@FixtureWooBot'
const wooMentionEntity = { entities: [{ type: 'mention', offset: 0, length: wooMention.length }] }
const wooSender = { id: wooTelegramId, is_bot: true, first_name: 'Woo' }
const disposers: (() => Promise<void>)[] = []

function joinReply(
  chat: MockTelegramChat,
  messageId: number,
  requester = guest,
  text = '/join@FixtureWooBot'
) {
  return {
    reply_to_message: {
      message_id: messageId,
      from: requester,
      chat,
      date: Math.floor(Date.now() / 1000),
      text
    }
  }
}

afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function waitFor(assert: () => void | Promise<void>) {
  return vi.waitFor(assert, { timeout: 4500, interval: 25 })
}

function requestFromTurn(input: AgentTurnInput, path: string, body: object, key?: string) {
  return fetch(`${input.env?.['COWOO_DAEMON_URL']}/api/threads/current${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.env?.['COWOO_TURN_TOKEN']}`,
      'Content-Type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {})
    },
    body: JSON.stringify(body)
  })
}

async function postFromTurn(input: AgentTurnInput, path: string, body: object, key?: string) {
  const response = await requestFromTurn(input, path, body, key)
  expect(response.ok, await response.clone().text()).toBe(true)
  return response
}

function pauseBeforeEngine() {
  const original = ThreadArtifactService.prototype.onTurnStart
  const release = Promise.withResolvers<void>()
  const onTurnStart = vi.spyOn(ThreadArtifactService.prototype, 'onTurnStart')
  onTurnStart.mockImplementation(async function (this: ThreadArtifactService, ...args) {
    await release.promise
    return original.apply(this, args)
  })
  return {
    waitUntilPaused: () => waitFor(() => expect(onTurnStart).toHaveBeenCalledTimes(1)),
    resume: () => release.resolve()
  }
}

async function harness(
  options: {
    webhook?: boolean
    answer?: (input: AgentTurnInput) => string | null | Promise<string | null>
  } = {}
) {
  const home = await mkdtemp(join(tmpdir(), 'cowoo-telegram-'))
  const paths = resolveCowooPaths(home)
  const fixture = new MockTelegramApi()
  const wooToken = fixture.bot(wooTelegramId, 'FixtureWooBot', options.webhook)
  const agentToken = fixture.bot(agentTelegramId, 'FixtureAgentBot')
  const credentials = new TurnMcpCredentials()
  const scopedPermissions: (string | undefined)[] = []
  const runTurn = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      scopedPermissions.push(
        credentials.resolve(input.env?.['COWOO_TURN_TOKEN'] ?? '')?.permissionMode
      )
      yield {
        type: 'session_init',
        nativeSessionId: input.resumeHandle?.nativeSessionId ?? input.turnKey
      }
      const text = options.answer ? await options.answer(input) : 'Fixture reply'
      if (text !== null && input.env?.['COWOO_THREAD_ID'] === WOO_THREAD_ID) {
        yield { type: 'message_delta', text }
      } else if (text !== null) {
        yield { type: 'message_delta', text: 'Unpublished draft' }
        await postFromTurn(input, '/publications', { text })
      }
      yield { type: 'turn_complete' }
    })
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(home, 'daemon.json'))
  const seeds = new CowooDatabase(paths.dbFile)
  const repository = new ProjectRepository(seeds.db, paths)
  const project = repository.createProjectWithManager({
    name: 'Telegram Test',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const other = repository.createProjectWithManager({
    name: 'Other Test',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const member = repository.createAgent({
    scope: 'project',
    projectId: project.project.id,
    name: 'Builder',
    engine: 'claude',
    model: null,
    config: {}
  })
  const outsider = repository.createAgent({
    scope: 'project',
    projectId: other.project.id,
    name: 'Outsider',
    engine: 'claude',
    model: null,
    config: {}
  })
  repository.updateAgentConfig(project.manager.id, { permissionMode: 'ask' })
  seeds.close()
  const events: DaemonWsEvent[] = []
  const logs: unknown[] = []
  let daemon: RunningDaemon | undefined
  let socket: WebSocket | undefined
  const start = async () => {
    daemon = await startDaemonServer({
      cowooHome: home,
      turnCredentials: credentials,
      log: (entry) => logs.push(entry),
      connectors: {
        secretStore: ConnectorSecretStore.forCowooHome(home, true),
        telegram: { client: new TelegramClient(fixture.fetch) }
      }
    })
    socket = new WebSocket(`ws://${daemon.host}:${daemon.port}/ws?token=${daemon.token}`)
    socket.addEventListener('message', (event) => {
      const parsed = DaemonWsEventSchema.safeParse(JSON.parse(String(event.data)))
      if (parsed.success) events.push(parsed.data)
    })
    await waitFor(() => expect(socket?.readyState).toBe(WebSocket.OPEN))
  }
  const stop = async () => {
    socket?.close()
    await daemon?.close()
    daemon = undefined
  }
  disposers.push(async () => {
    await stop()
    await rm(home, { recursive: true, force: true })
  })
  await start()

  const rest = (path: string, method = 'GET', body?: unknown, token = daemon!.token) =>
    fetch(`http://${daemon!.host}:${daemon!.port}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  const request = (path: string, method = 'GET', body?: unknown) =>
    rest(apiPath + path, method, body)
  const snapshot = async (path = '', method = 'GET', input?: unknown) => {
    const response = await request(path, method, input)
    const body = await response.json()
    expect(response.ok, JSON.stringify(body)).toBe(true)
    return TelegramOverviewResponseSchema.parse(body).overview
  }
  const configureWoo = async () => {
    const settings = (await (await rest('/api/settings/woo')).json()).settings
    expect(
      (
        await rest('/api/settings/woo', 'PUT', {
          ...settings,
          engine: 'claude',
          permissionMode: 'ask',
          projectDirectory: home
        })
      ).ok
    ).toBe(true)
  }
  const configureBot = async (role: 'woo' | 'agent', agentId = member.id) => {
    const data = await snapshot(
      '/bots',
      'POST',
      role === 'woo' ? { role, token: wooToken } : { role, token: agentToken, agentId }
    )
    return data.bots.find((bot) => bot.role === role)!.id
  }
  const readDatabase = <Result>(action: (db: CowooDatabase['db']) => Result): Result => {
    const db = new CowooDatabase(paths.dbFile)
    try {
      return action(db.db)
    } finally {
      db.close()
    }
  }
  const createTaskThread = (title: string, projectId = project.project.id) =>
    readDatabase((db) => new ProjectRepository(db, paths).createThread({ projectId, title }))
  const preparePairing = async (botId: string, token = wooToken) => {
    const response = await request('/pairings', 'POST', { botId })
    expect(response.status).toBe(201)
    const pairing = TelegramStartPairingResponseSchema.parse(await response.json())
    const code = new URL(pairing.startUrl).searchParams.get('start')!
    fixture.message(token, ownerChat, owner, 101, `/start ${code}`)
    fixture.message(token, { id: guest.id, type: 'private' }, guest, 102, `/start ${code}`)
    await waitFor(async () => {
      expect((await snapshot()).pairing).toMatchObject({
        status: 'awaiting_confirmation',
        candidate: { userId: String(owner.id) }
      })
    })
    return pairing.pairingId
  }
  const pair = async (botId: string, token = wooToken) =>
    snapshot(`/pairings/${await preparePairing(botId, token)}/confirm`, 'POST')
  const startBind = async (botId: string, projectId: string) => {
    const response = await request('/binding-requests', 'POST', { botId, projectId })
    expect(response.status).toBe(201)
    return TelegramStartBindingResponseSchema.parse(await response.json())
  }
  const bind = async (botId: string, chat: MockTelegramChat, projectId = project.project.id) => {
    const binding = await startBind(botId, projectId)
    const code = new URL(binding.startGroupUrl).searchParams.get('startgroup')!
    fixture.message(wooToken, chat, guest, 201, `/start@FixtureWooBot ${code}`)
    fixture.message(agentToken, chat, owner, 202, `/start@FixtureAgentBot ${code}`)
    await waitFor(async () =>
      expect(
        (await snapshot()).bindingRequests.find(({ id }) => id === binding.requestId)?.status
      ).toBe('waiting_for_group')
    )
    fixture.message(wooToken, chat, owner, 203, `/start@FixtureWooBot ${code}`)
    await waitFor(async () =>
      expect(
        (await snapshot()).bindingRequests.find(({ id }) => id === binding.requestId)?.status
      ).toBe('bound')
    )
    const data = await snapshot()
    const bindingId = data.bindingRequests.find(({ id }) => id === binding.requestId)?.bindingId
    return data.bindings.find(({ id }) => id === bindingId)!
  }
  const threadId = (chat: MockTelegramChat, key = 'chat'): string | undefined =>
    readDatabase(
      (db) =>
        (
          db
            .prepare(`SELECT t.thread_id FROM telegram_topics t JOIN telegram_bindings b
      ON b.id = t.binding_id AND b.revision = t.binding_revision
      WHERE t.topic_key = $key AND b.id = (
        SELECT binding_id FROM telegram_binding_positions WHERE chat_id = $chatId
          AND position_key IN ($key, '') ORDER BY position_key DESC LIMIT 1
      )`)
            .get({ chatId: String(chat.id), key }) as { thread_id: string } | undefined
        )?.thread_id
    )
  const deliveries = async (id: string) =>
    TelegramDeliveriesResponseSchema.parse(
      await (await request(`/deliveries?threadId=${encodeURIComponent(id)}`)).json()
    ).deliveries
  const waitForDelivery = async (
    path: () => string | undefined,
    messageId: number,
    status: TelegramDelivery['status'] = 'sent'
  ) => {
    let delivery: TelegramDelivery | undefined
    await waitFor(async () => {
      const id = path()
      expect(id).toBeTruthy()
      delivery = (await deliveries(id!)).find((item) => item.source.messageId === String(messageId))
      const failure =
        delivery?.status === 'failed'
          ? readDatabase((db) =>
              db
                .prepare('SELECT status, content, reply_to_message_id FROM messages WHERE id = ?')
                .get(delivery!.responseMessageId)
            )
          : null
      expect(delivery?.status, JSON.stringify({ issue: delivery?.issue, response: failure })).toBe(
        status
      )
    })
    return delivery!
  }
  return {
    home,
    fixture,
    wooToken,
    agentToken,
    runTurn,
    project,
    other,
    member,
    outsider,
    events,
    logs,
    start,
    stop,
    rest,
    request,
    snapshot,
    bind,
    startBind,
    preparePairing,
    pair,
    configureBot,
    configureWoo,
    createTaskThread,
    readDatabase,
    threadId,
    deliveries,
    waitForDelivery,
    credentials,
    scopedPermissions
  }
}

it('delivers a pinned discussion summary after the early reply and a later Desktop turn', async () => {
  let summaryId: string | undefined
  const h = await harness({
    answer: async (input) => {
      if (input.prompt.includes('Close this discussion from Desktop')) {
        const body = { summary: 'Forum task completed' }
        const closed = await postFromTurn(input, '/discussions/active/close', body, 'close-once')
        summaryId = (await closed.json()).summary_message_id
        await requestFromTurn(input, '/discussions/active/close', body, 'close-once')
        return null
      }
      if (input.env?.['COWOO_AGENT_ID'] === h.member.id) return 'Internal handoff progress'
      await postFromTurn(input, '/discussions', {
        topic: 'Forum investigation',
        participants: ['Builder']
      })
      await postFromTurn(input, '/publications', { text: 'Early public reply' })
      await postFromTurn(input, '/publications', {
        text: '<mention>@Builder</mention> internal handoff instructions'
      })
      return null
    }
  })
  const bot = await h.configureBot('woo')
  const builderBot = await h.configureBot('agent')
  await h.pair(bot)
  const binding = await h.bind(bot, forum)
  await h.snapshot(`/bindings/${binding.id}/bots/${builderBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  const topic = { ...typeTopic, message_thread_id: 42 }
  h.fixture.message(h.wooToken, forum, owner, 246, '/cowoo@FixtureWooBot investigate this', topic)
  const first = await h.waitForDelivery(() => h.threadId(forum, 'topic:42'), 246)
  expect(h.fixture.accepted.map(({ body }) => body.text)).toEqual([
    `${h.project.manager.name}: Early public reply`
  ])
  expect(
    h.readDatabase((db) => new TelegramRequestStore(db).get(first.requestMessageId)?.state)
  ).toBe('finished')
  await waitFor(() =>
    expect(
      h.readDatabase((db) =>
        db
          .prepare(
            "SELECT 1 FROM messages WHERE content = 'Internal handoff progress' AND turn_pending = 0"
          )
          .get()
      )
    ).toBeTruthy()
  )

  h.fixture.failNextSend(agentTelegramId, 'rate_limited')
  expect(
    (
      await h.rest(`/api/threads/${first.threadId}/messages`, 'POST', {
        targetAgentId: h.member.id,
        content: '<mention>@Builder</mention> Close this discussion from Desktop'
      })
    ).ok
  ).toBe(true)
  await waitFor(async () => {
    expect(summaryId).toBeTruthy()
    const deliveries = await h.deliveries(first.threadId)
    expect(deliveries).toMatchObject([
      {
        id: summaryId,
        responseMessageId: summaryId,
        requestMessageId: first.requestMessageId,
        sendingBotId: builderBot,
        source: first.source,
        status: 'sent'
      },
      { id: first.id, responseMessageId: first.responseMessageId, status: 'sent' }
    ])
    expect(
      h.events.some(
        (event) =>
          event.kind === 'telegram_delivery_updated' &&
          event.delivery.id === summaryId &&
          event.delivery.status === 'sent'
      )
    ).toBe(true)
  })
  const attempts = h.fixture.calls.filter(
    ({ method, body }) => method === 'sendMessage' && body.text === 'Forum task completed'
  )
  expect(attempts).toHaveLength(2)
  const sentSummary = h.fixture.accepted.find(({ body }) => body.text === 'Forum task completed')
  expect(sentSummary).toMatchObject({
    botId: agentTelegramId,
    body: {
      chat_id: String(forum.id),
      message_thread_id: 42,
      reply_parameters: { message_id: 246 }
    }
  })
  await h.stop()
  await h.start()
  expect(await h.deliveries(first.threadId)).toHaveLength(2)
  expect(h.fixture.accepted).toHaveLength(2)
})

it('keeps a Desktop-started discussion in Cowoo after a Telegram request in the same thread', async () => {
  let localSummary: string | undefined
  const h = await harness({
    answer: async (input) => {
      if (!input.prompt.includes('Start a Desktop-only discussion')) return 'First Telegram reply'
      await postFromTurn(input, '/discussions', { topic: 'Desktop-only work' })
      const close = await postFromTurn(input, '/discussions/active/close', {
        summary: 'Local findings'
      })
      localSummary = (await close.json()).summary_message_id
      return null
    }
  })
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, forum)
  const topic = { ...typeTopic, message_thread_id: 43 }
  h.fixture.message(h.wooToken, forum, owner, 247, '/cowoo@FixtureWooBot first task', topic)
  const first = await h.waitForDelivery(() => h.threadId(forum, 'topic:43'), 247)
  expect(
    (
      await h.rest(`/api/threads/${first.threadId}/messages`, 'POST', {
        targetAgentId: h.project.manager.id,
        content: `<mention>@${h.project.manager.name}</mention> Start a Desktop-only discussion`
      })
    ).ok
  ).toBe(true)
  await waitFor(() => {
    expect(localSummary).toBeTruthy()
    expect(
      h.readDatabase((db) =>
        db.prepare('SELECT turn_pending FROM messages WHERE id = ?').get(localSummary!)
      )
    ).toMatchObject({ turn_pending: 0 })
  })
  expect(
    h.readDatabase((db) =>
      db
        .prepare(`SELECT COUNT(*) AS count
    FROM telegram_discussion_requests`)
        .get()
    )
  ).toMatchObject({ count: 0 })
  expect(await h.deliveries(first.threadId)).toHaveLength(1)
  expect(h.fixture.accepted).toHaveLength(1)
})

it('delivers only the terminal explicit reply and deduplicates the first reply path', async () => {
  let requestId: string
  let finalMessageId: string | undefined
  const h = await harness({
    answer: async (input) => {
      if (input.prompt.includes('Fail the follow-up')) {
        await postFromTurn(input, '/publications', {
          replyTo: requestId,
          text: 'Failed explicit reply'
        })
        throw new Error('Fixture follow-up failed')
      }
      if (input.prompt.includes('Finish the follow-up')) {
        await postFromTurn(input, '/publications', {
          replyTo: requestId,
          text: 'Explicit progress'
        })
        const body = { replyTo: requestId, text: 'Final explicit reply' }
        const response = await postFromTurn(input, '/publications', body, 'explicit-final')
        finalMessageId = (await response.json()).message_id
        const repeated = await postFromTurn(input, '/publications', body, 'explicit-final')
        expect((await repeated.json()).message_id).toBe(finalMessageId)
        return null
      }
      requestId = h.readDatabase(
        (db) =>
          (
            db
              .prepare(`SELECT id FROM telegram_requests
        WHERE json_extract(source_json, '$.messageId') = '248'`)
              .get() as { id: string }
          ).id
      )
      await postFromTurn(input, '/publications', {
        replyTo: requestId,
        text: 'First explicit reply'
      })
      return null
    }
  })
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, forum)
  h.fixture.message(h.wooToken, forum, owner, 248, '/cowoo@FixtureWooBot first task', {
    ...typeTopic,
    message_thread_id: 44
  })
  const first = await h.waitForDelivery(() => h.threadId(forum, 'topic:44'), 248)
  const sendDesktop = (text: string) =>
    h.rest(`/api/threads/${first.threadId}/messages`, 'POST', {
      targetAgentId: h.project.manager.id,
      content: `<mention>@${h.project.manager.name}</mention> ${text}`
    })
  expect((await sendDesktop('Fail the follow-up')).ok).toBe(true)
  await waitFor(() =>
    expect(
      h.readDatabase((db) =>
        db
          .prepare(
            "SELECT 1 FROM messages WHERE content = 'Fixture follow-up failed' AND status = 'error'"
          )
          .get()
      )
    ).toBeTruthy()
  )
  expect((await sendDesktop('Finish the follow-up')).ok).toBe(true)
  await waitFor(async () => {
    expect(finalMessageId).toBeTruthy()
    expect(await h.deliveries(first.threadId)).toMatchObject([
      { responseMessageId: finalMessageId, requestMessageId: requestId, status: 'sent' },
      { responseMessageId: first.responseMessageId, requestMessageId: requestId, status: 'sent' }
    ])
  })
  expect(h.fixture.accepted.map(({ body }) => body.text)).toEqual(
    ['First explicit reply', 'Final explicit reply'].map(
      (text) => `${h.project.manager.name}: ${text}`
    )
  )
})

it.each(['group is rebound', 'topic is closed'] as const)(
  'cancels the second delivery when the original %s',
  async (scenario) => {
    let summaryId: string | undefined
    const h = await harness({
      answer: async (input) => {
        if (input.prompt.includes('Finish after routing changed')) {
          const close = await postFromTurn(input, '/discussions/active/close', {
            summary: 'Late findings'
          })
          summaryId = (await close.json()).summary_message_id
          return null
        }
        await postFromTurn(input, '/discussions', { topic: 'Bound forum work' })
        return 'First reply to the forum'
      }
    })
    const bot = await h.configureBot('woo')
    await h.pair(bot)
    const binding = await h.bind(bot, forum)
    const topic = { ...typeTopic, message_thread_id: 45 }
    h.fixture.message(h.wooToken, forum, owner, 249, '/cowoo@FixtureWooBot first task', topic)
    const first = await h.waitForDelivery(() => h.threadId(forum, 'topic:45'), 249)
    if (scenario === 'group is rebound') {
      await h.snapshot(`/bindings/${binding.id}`, 'PATCH', {
        expectedRevision: binding.revision,
        projectId: h.other.project.id,
        confirmRebind: true
      })
    } else {
      const close = h.fixture.message(h.wooToken, forum, owner, 250, '', {
        ...topic,
        forum_topic_closed: {}
      })
      await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(close))
    }
    expect(
      (
        await h.rest(`/api/threads/${first.threadId}/messages`, 'POST', {
          targetAgentId: h.project.manager.id,
          content: `<mention>@${h.project.manager.name}</mention> Finish after routing changed`
        })
      ).ok
    ).toBe(true)
    await waitFor(async () => {
      expect(summaryId).toBeTruthy()
      expect(await h.deliveries(first.threadId)).toMatchObject([
        {
          responseMessageId: summaryId,
          requestMessageId: first.requestMessageId,
          status: 'cancelled',
          issue: { code: scenario === 'group is rebound' ? 'binding_changed' : 'topic_unavailable' }
        },
        { responseMessageId: first.responseMessageId, status: 'sent' }
      ])
    })
    expect(h.fixture.calls.filter(({ method }) => method === 'sendMessage')).toHaveLength(1)
  }
)

it('binds an existing thread from a Telegram share and exposes its topic before any task runs', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const initial = await h.startBind(bot, h.project.project.id)
  h.fixture.message(h.wooToken, forum, owner, 250, initial.bindCommand)
  await waitFor(async () => expect((await h.snapshot()).bindings).toHaveLength(1))
  const legacy = (await h.snapshot()).bindings[0]!

  const thread = h.createTaskThread('Existing Task')
  const expectedLink = {
    threadId: thread.id,
    url: 'https://t.me/c/504/44'
  }
  const topic = { ...typeTopic, message_thread_id: 44 }
  const setup = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    251,
    `cowoo://threads/${thread.id}\r\n\r\n/bind@FixtureWooBot`,
    topic
  )
  h.fixture.replayUpdate(h.wooToken, setup)
  await waitFor(async () => {
    expect((await h.snapshot()).threadLinks).toMatchObject([expectedLink])
    expect(h.events).toContainEqual(
      expect.objectContaining({
        kind: 'telegram_connector_updated',
        overview: expect.objectContaining({ threadLinks: [expect.objectContaining(expectedLink)] })
      })
    )
    expect(
      h.fixture.accepted.filter(
        ({ body }) => JSON.stringify(body.reply_parameters) === JSON.stringify({ message_id: 251 })
      )
    ).toMatchObject([
      {
        botId: wooTelegramId,
        body: {
          message_thread_id: 44,
          text: 'This Telegram topic is now linked to “Existing Task”.'
        }
      }
    ])
  })
  const [link] = (await h.snapshot()).threadLinks
  expect(link?.bindingId).not.toBe(legacy.id)
  expect(h.runTurn).not.toHaveBeenCalled()

  h.fixture.message(h.wooToken, forum, owner, 252, '/cowoo@FixtureWooBot check login', topic)
  const result = await h.waitForDelivery(() => thread.id, 252)
  expect(result.source).toMatchObject({ bindingId: link?.bindingId, messageThreadId: '44' })
  expect(
    h.fixture.accepted.find(({ messageId }) => messageId === Number(result.externalMessageIds[0]))
      ?.body
  ).toMatchObject({
    chat_id: String(forum.id),
    message_thread_id: 44,
    reply_parameters: { message_id: 252 }
  })
  expect(h.threadId(forum, 'topic:44')).toBe(thread.id)
  expect(h.runTurn).toHaveBeenCalledTimes(1)
})

it('allows only the paired owner to bind active unmapped threads in their current forum topic', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const publicForum = { ...forum, username: 'ProjectForum' }
  const legacy = await h.bind(bot, publicForum)
  const thread = h.createTaskThread('Existing Task')
  const spare = h.createTaskThread('Spare Task')
  const archived = h.createTaskThread('Archived Task')
  const elsewhere = h.createTaskThread('Other Project Task', h.other.project.id)
  expect((await h.rest(`/api/threads/${archived.id}/archive`, 'POST')).ok).toBe(true)
  const key = { ...typeTopic, message_thread_id: 45 }
  const link = formatThreadLink(thread.projectId, thread.id)
  h.fixture.message(h.wooToken, publicForum, guest, 261, `/bind@FixtureWooBot ${link}`, key)
  h.fixture.message(h.wooToken, publicForum, owner, 262, `/bind@OtherBot ${link}`, key)
  h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    263,
    `/bind@FixtureWooBot cowoo://threads/${archived.id}`,
    key
  )
  const rejected = h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    264,
    `/bind@FixtureWooBot ${formatThreadLink(thread.projectId, elsewhere.id)}`,
    key
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(rejected))
  expect((await h.snapshot()).threadLinks).toEqual([])
  expect(h.threadId(publicForum, 'topic:45')).toBeUndefined()

  h.fixture.message(h.wooToken, publicForum, owner, 265, `/bind@FixtureWooBot ${link}`)
  await waitFor(async () =>
    expect((await h.snapshot()).threadLinks).toMatchObject([
      { threadId: thread.id, url: 'https://t.me/ProjectForum/1' }
    ])
  )
  h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    266,
    `/bind@FixtureWooBot cowoo://threads/${spare.id}`
  )
  const conflicting = h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    267,
    `/bind@FixtureWooBot ${link}`,
    key
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(conflicting))
  expect(h.threadId(publicForum, 'general')).toBe(thread.id)
  expect(h.threadId(publicForum, 'topic:45')).toBeUndefined()
  expect(h.runTurn).not.toHaveBeenCalled()

  expect((await h.rest(`/api/threads/${thread.id}/archive`, 'POST')).ok).toBe(true)
  expect((await h.snapshot()).threadLinks).toEqual([])
  expect((await h.rest(`/api/threads/${thread.id}/unarchive`, 'POST')).ok).toBe(true)
  expect((await h.snapshot()).threadLinks).toHaveLength(1)
  const [general] = (await h.snapshot()).threadLinks
  const moved = await h.snapshot(`/bindings/${general!.bindingId}`, 'PATCH', {
    expectedRevision: 1,
    projectId: h.other.project.id,
    confirmRebind: true
  })
  expect(moved.threadLinks).toEqual([])
  expect(moved.bindings.find(({ id }) => id === legacy.id)?.projectId).toBe(h.project.project.id)
})

it('directly binds an ordinary group to an existing thread once the Woo Bot is a member', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const thread = h.createTaskThread('Ordinary group task')
  const bindingText = `cowoo://threads/${thread.id}\n/bind@FixtureWooBot`
  h.fixture.member(wooTelegramId, group.id, 'left')
  h.fixture.message(h.wooToken, group, owner, 281, bindingText)
  await waitFor(() => expect(h.fixture.accepted.at(-1)?.body.text).toContain('permission to send'))
  expect((await h.snapshot()).bindings).toEqual([])
  h.fixture.member(wooTelegramId, group.id, 'member')
  h.fixture.message(h.wooToken, group, owner, 282, bindingText)
  await waitFor(async () => {
    const { bindings, threadLinks } = await h.snapshot()
    expect(bindings).toMatchObject([{ isForum: false, projectId: thread.projectId }])
    expect(threadLinks).toEqual([{ threadId: thread.id, bindingId: bindings[0]?.id, url: null }])
  })
  h.fixture.message(h.wooToken, group, owner, 283, '/cowoo@FixtureWooBot check existing thread')
  const delivery = await h.waitForDelivery(() => thread.id, 283)
  const sent = h.fixture.accepted.find(
    ({ messageId }) => messageId === Number(delivery.externalMessageIds[0])
  )!
  expect(sent.body).toMatchObject({
    chat_id: String(group.id),
    reply_parameters: { message_id: 283 }
  })
  expect(sent.body).not.toHaveProperty('message_thread_id')
  expect(h.threadId(group)).toBe(thread.id)
})

it.each([
  { chat: group, key: 'chat', target: {}, text: wooMention, entity: wooMentionEntity },
  {
    chat: forum,
    key: 'topic:66',
    target: { ...typeTopic, message_thread_id: 66 },
    text: `${wooMention} can you help?`,
    entity: wooMentionEntity
  },
  { chat: forum, key: 'general', target: {}, text: '/bind@FixtureWooBot', entity: {} }
])('links an existing thread from a recorded Bot prompt in $key', async (location) => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const { chat, key, target, text, entity } = location
  const promptUpdate = h.fixture.message(h.wooToken, chat, owner, 320, text, {
    ...target,
    ...entity
  })
  h.fixture.replayUpdate(h.wooToken, promptUpdate)
  const duplicate = h.fixture.message(h.wooToken, chat, owner, 321, text, { ...target, ...entity })
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(duplicate))
  expect(h.fixture.accepted).toHaveLength(1)
  const prompt = h.fixture.accepted[0]!
  expect(prompt.body).toMatchObject({
    chat_id: String(chat.id),
    text: expect.stringContaining('Copy thread link, then reply here with the link.'),
    reply_parameters: { message_id: 320 },
    ...('message_thread_id' in target ? { message_thread_id: target.message_thread_id } : {})
  })
  expect((await h.snapshot()).bindings).toEqual([])
  expect(h.runTurn).not.toHaveBeenCalled()

  if (key === 'topic:66') {
    await h.stop()
    await h.start()
  }
  const thread = h.createTaskThread('Link from Telegram prompt', h.other.project.id)
  const link =
    key === 'chat' ? `cowoo://threads/${thread.id}` : formatThreadLink(thread.projectId, thread.id)
  const reply = { ...target, ...joinReply(chat, prompt.messageId, wooSender) }
  h.fixture.message(h.wooToken, chat, owner, 322, link, reply)
  await waitFor(async () =>
    expect((await h.snapshot()).threadLinks).toMatchObject([{ threadId: thread.id }])
  )
  expect(h.threadId(chat, key)).toBe(thread.id)
  expect(h.runTurn).not.toHaveBeenCalled()

  const binding = (await h.snapshot()).bindings[0]!
  await h.snapshot(`/bindings/${binding.id}?expectedRevision=${binding.revision}`, 'DELETE')
  const replacement = h.createTaskThread('Replacement requires a new prompt')
  const consumed = h.fixture.message(
    h.wooToken,
    chat,
    owner,
    323,
    `cowoo://threads/${replacement.id}`,
    reply
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(consumed))
  expect((await h.snapshot()).bindings).toEqual([])
})

it('rejects replies to unrelated Bot messages and prompts from the wrong owner, bot or location', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.configureBot('agent')
  await h.pair(bot)
  const topic = { ...typeTopic, message_thread_id: 67 }
  const guestMention = h.fixture.message(h.wooToken, forum, guest, 325, wooMention, {
    ...topic,
    ...wooMentionEntity
  })
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(guestMention))
  expect(h.fixture.accepted).toEqual([])
  h.fixture.message(h.wooToken, forum, owner, 326, wooMention, { ...topic, ...wooMentionEntity })
  await waitFor(() => expect(h.fixture.accepted).toHaveLength(1))

  const prompt = h.fixture.accepted[0]!
  const thread = h.createTaskThread('Only the intended reply may bind')
  const link = `cowoo://threads/${thread.id}`
  const reply = { ...topic, ...joinReply(forum, prompt.messageId, wooSender) }
  h.fixture.message(h.wooToken, forum, guest, 327, link, reply)
  h.fixture.message(h.wooToken, forum, owner, 328, link, {
    ...topic,
    ...joinReply(forum, prompt.messageId + 1, wooSender)
  })
  h.fixture.message(h.wooToken, forum, owner, 329, link, { ...reply, message_thread_id: 68 })
  const wrongChat = h.fixture.message(
    h.wooToken,
    group,
    owner,
    330,
    link,
    joinReply(group, prompt.messageId, wooSender)
  )
  const wrongBot = h.fixture.message(h.agentToken, forum, owner, 331, link, reply)
  await waitFor(() => {
    expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(wrongChat)
    expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(wrongBot)
  })
  expect((await h.snapshot()).bindings).toEqual([])

  await h.snapshot('/owner', 'DELETE')
  await h.pair(bot)
  const stale = h.fixture.message(h.wooToken, forum, owner, 332, link, reply)
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(stale))
  expect((await h.snapshot()).bindings).toEqual([])

  h.fixture.message(h.wooToken, forum, owner, 333, '/bind@FixtureWooBot', topic)
  await waitFor(() => expect(h.fixture.accepted).toHaveLength(2))
  h.fixture.message(h.wooToken, forum, owner, 334, link, {
    ...topic,
    ...joinReply(forum, h.fixture.accepted[1]!.messageId, wooSender)
  })
  await waitFor(() => expect(h.threadId(forum, 'topic:67')).toBe(thread.id))
})

it.each(['Desktop', 'project-qualified'] as const)(
  'binds a complete %s link after a real Owner mention and preserves the mapping',
  async (format) => {
    const h = await harness()
    const bot = await h.configureBot('woo')
    await h.pair(bot)
    const thread = h.createTaskThread('Link directly with a mention')
    const link =
      format === 'Desktop'
        ? `cowoo://threads/${thread.id}`
        : formatThreadLink(thread.projectId, thread.id)
    const body = `${wooMention} ${link}`
    h.fixture.message(h.wooToken, group, guest, 337, body, wooMentionEntity)
    const noEntity = h.fixture.message(h.wooToken, group, owner, 338, body)
    await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(noEntity))
    expect((await h.snapshot()).bindings).toEqual([])
    expect(h.fixture.accepted).toEqual([])

    h.fixture.message(h.wooToken, group, owner, 339, body, wooMentionEntity)
    await waitFor(() => expect(h.threadId(group)).toBe(thread.id))
    expect(h.runTurn).not.toHaveBeenCalled()
    const replacement = h.createTaskThread('Keep the original binding')
    h.fixture.message(
      h.wooToken,
      group,
      owner,
      340,
      `${wooMention} cowoo://threads/${replacement.id}`,
      wooMentionEntity
    )
    await waitFor(() =>
      expect(h.fixture.accepted.at(-1)?.body.text).toContain('already has a Cowoo binding')
    )
    h.fixture.message(
      h.wooToken,
      group,
      owner,
      341,
      `${wooMention} please review ${link}`,
      wooMentionEntity
    )
    await h.waitForDelivery(() => thread.id, 341)
    expect(h.threadId(group)).toBe(thread.id)
    expect(
      h.fixture.accepted.some(({ body: sent }) => String(sent.text).includes('Copy thread link'))
    ).toBe(false)
  }
)

it('guides a bare mention with a legacy group default and keeps task-driven thread creation', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const legacy = await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, owner, 342, wooMention, wooMentionEntity)
  await waitFor(() => expect(h.fixture.accepted.at(-1)?.body.text).toContain('Copy thread link'))
  expect(h.threadId(group)).toBeUndefined()
  expect(h.runTurn).not.toHaveBeenCalled()

  h.fixture.message(h.wooToken, group, owner, 343, `${wooMention} start a task`, wooMentionEntity)
  const delivery = await h.waitForDelivery(() => h.threadId(group), 343)
  expect(delivery.source.bindingId).toBe(legacy.id)
  expect((await h.snapshot()).threadLinks).toEqual([
    { threadId: delivery.threadId, bindingId: legacy.id, url: null }
  ])
})

it('pins a project in General without creating a thread until the first addressed tasks', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const publicForum = { ...forum, username: 'ProjectForum' }
  const projectId = h.other.project.id
  h.readDatabase((db) => {
    db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(h.project.project.name, projectId)
  })
  h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    284,
    `/bind@FixtureWooBot project:${h.project.project.name}`
  )
  await waitFor(() => expect(h.fixture.accepted.at(-1)?.body.text).toContain('Use its project ID'))
  expect((await h.snapshot()).bindings).toEqual([])

  h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    285,
    `/bind@FixtureWooBot project: ${projectId}`
  )
  await waitFor(async () =>
    expect((await h.snapshot()).bindings).toMatchObject([
      {
        projectId,
        isForum: true,
        title: 'Project Forum / General'
      }
    ])
  )
  const threads = () =>
    h.readDatabase((db) =>
      db
        .prepare('SELECT id FROM threads WHERE project_id = ? AND direct_agent_id IS NULL')
        .all(projectId)
    )
  expect(threads()).toEqual([])
  expect((await h.snapshot()).threadLinks).toEqual([])
  h.fixture.message(h.wooToken, publicForum, owner, 344, wooMention, wooMentionEntity)
  const pendingProject = h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    345,
    '/bind@FixtureWooBot'
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(pendingProject))
  expect(
    h.fixture.accepted.some(({ body }) => String(body.text).includes('Copy thread link'))
  ).toBe(false)
  expect(threads()).toEqual([])
  const alias = '@FixtureWooBot'
  const mention = { entities: [{ type: 'mention', offset: 0, length: alias.length }] }
  const update = h.fixture.message(
    h.wooToken,
    publicForum,
    owner,
    286,
    `${alias} first task`,
    mention
  )
  h.fixture.replayUpdate(h.wooToken, update)
  h.fixture.message(h.wooToken, publicForum, owner, 287, '/cowoo@FixtureWooBot next task')
  const first = await h.waitForDelivery(() => h.threadId(publicForum, 'general'), 286)
  const second = await h.waitForDelivery(() => h.threadId(publicForum, 'general'), 287)
  expect(first.threadId).toBe(second.threadId)
  expect(threads()).toEqual([{ id: first.threadId }])
  expect((await h.snapshot()).threadLinks).toMatchObject([
    { threadId: first.threadId, url: 'https://t.me/ProjectForum/1' }
  ])
  expect(h.runTurn).toHaveBeenCalledTimes(2)
})

it('binds a Desktop project share by matching project IDs and creates a thread on the first task', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const projectId = h.other.project.id
  const topic = { ...typeTopic, message_thread_id: 69 }
  const share = (linkedId = projectId, selectedId = linkedId) =>
    `cowoo://projects/${linkedId}\r\n\r\n/bind@FixtureWooBot project:${selectedId}`
  const threads = () =>
    h.readDatabase((db) =>
      db
        .prepare('SELECT id FROM threads WHERE project_id = ? AND direct_agent_id IS NULL')
        .all(projectId)
    )

  h.fixture.message(h.wooToken, forum, guest, 346, share(), topic)
  const mismatch = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    347,
    share(projectId, h.project.project.id),
    topic
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(mismatch))
  expect((await h.snapshot()).bindings).toEqual([])
  expect(h.fixture.accepted).toEqual([])

  const projectName = randomUUID()
  h.readDatabase((db) => {
    db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(projectName, projectId)
  })
  h.fixture.message(h.wooToken, forum, owner, 348, share(projectName), topic)
  await waitFor(() =>
    expect(h.fixture.accepted.at(-1)?.body.text).toBe('Choose an active Cowoo project.')
  )
  expect((await h.snapshot()).bindings).toEqual([])

  h.fixture.message(h.wooToken, forum, owner, 349, share(), topic)
  await waitFor(async () =>
    expect((await h.snapshot()).bindings).toMatchObject([
      { projectId, title: 'Project Forum / Topic 69', bots: [{ botId: bot, enabled: true }] }
    ])
  )
  expect(threads()).toEqual([])
  expect((await h.snapshot()).threadLinks).toEqual([])
  expect(h.runTurn).not.toHaveBeenCalled()

  const task = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    350,
    `${wooMention} start the first task`,
    { ...topic, ...wooMentionEntity }
  )
  h.fixture.replayUpdate(h.wooToken, task)
  const reply = await h.waitForDelivery(() => h.threadId(forum, 'topic:69'), 350)
  expect(threads()).toEqual([{ id: reply.threadId }])
  expect(reply.source).toMatchObject({ chatId: String(forum.id), messageThreadId: '69' })
  expect(h.runTurn).toHaveBeenCalledTimes(1)
})

it('isolates projects and access grants within the same forum and never falls through an unavailable route', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.configureBot('agent')
  await h.pair(bot)
  const legacy = await h.bind(bot, forum)
  const left = { ...typeTopic, message_thread_id: 60 }
  const right = { ...typeTopic, message_thread_id: 61 }
  const target = h.createTaskThread('Cross-project work', h.other.project.id)
  h.fixture.message(
    h.agentToken,
    forum,
    owner,
    280,
    `/bind@FixtureAgentBot project:${h.other.project.id}`,
    { ...typeTopic, message_thread_id: 59 }
  )
  await waitFor(() =>
    expect(h.fixture.accepted.at(-1)?.body.text).toContain(
      'unavailable for the selected Cowoo project'
    )
  )
  expect((await h.snapshot()).bindings).toHaveLength(1)
  h.fixture.message(
    h.wooToken,
    forum,
    owner,
    288,
    `/bind@FixtureWooBot project:${h.project.project.name}`,
    left
  )
  h.fixture.message(
    h.wooToken,
    forum,
    owner,
    289,
    `/bind@FixtureWooBot ${formatThreadLink(target.projectId, target.id)}`,
    right
  )
  await waitFor(async () => expect((await h.snapshot()).bindings).toHaveLength(3))
  const { bindings } = await h.snapshot()
  const a = bindings.find(({ title }) => title.endsWith('Topic 60'))!
  const b = bindings.find(({ title }) => title.endsWith('Topic 61'))!
  expect(a).toMatchObject({ projectId: h.project.project.id, chatId: legacy.chatId })
  expect(b).toMatchObject({ projectId: h.other.project.id, chatId: legacy.chatId })

  h.fixture.message(h.wooToken, forum, guest, 290, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))
  const joinRequest = (await h.snapshot()).joinRequests[0]!
  expect(joinRequest.bindingId).toBe(legacy.id)
  await h.snapshot(`/join-requests/${joinRequest.id}/decision`, 'POST', { decision: 'approve' })
  const unauthorized = h.fixture.message(
    h.wooToken,
    forum,
    guest,
    291,
    '/cowoo@FixtureWooBot use the other project',
    right
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(unauthorized))
  expect(h.runTurn).not.toHaveBeenCalled()

  h.fixture.message(h.wooToken, forum, owner, 292, '/cowoo@FixtureWooBot start left', left)
  h.fixture.message(h.wooToken, forum, owner, 293, '/cowoo@FixtureWooBot start right', right)
  const leftReply = await h.waitForDelivery(() => h.threadId(forum, 'topic:60'), 292)
  const rightReply = await h.waitForDelivery(() => target.id, 293)
  expect(leftReply.source).toMatchObject({ bindingId: a.id, messageThreadId: '60' })
  expect(rightReply.source).toMatchObject({ bindingId: b.id, messageThreadId: '61' })
  expect(h.runTurn.mock.calls.map(([input]) => input.env?.['COWOO_PROJECT_ID'])).toEqual(
    expect.arrayContaining([h.project.project.id, h.other.project.id])
  )
  for (const [reply, messageId, topicId] of [
    [leftReply, 292, 60],
    [rightReply, 293, 61]
  ] as const) {
    const sent = h.fixture.accepted.find(
      ({ messageId: id }) => id === Number(reply.externalMessageIds[0])
    )
    expect(sent?.body).toMatchObject({
      chat_id: String(forum.id),
      message_thread_id: topicId,
      reply_parameters: { message_id: messageId }
    })
  }

  await h.snapshot(`/bindings/${b.id}/bots/${bot}`, 'PUT', {
    expectedRevision: b.revision,
    enabled: false
  })
  const disabled = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    294,
    '/cowoo@FixtureWooBot fallback forbidden',
    right
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(disabled))
  await h.snapshot(`/bindings/${b.id}/bots/${bot}`, 'PUT', {
    expectedRevision: b.revision,
    enabled: true
  })
  h.fixture.message(h.wooToken, forum, owner, 295, '', { ...right, forum_topic_closed: {} })
  const closed = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    296,
    '/cowoo@FixtureWooBot closed topic',
    right
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(closed))
  h.fixture.message(h.wooToken, forum, owner, 297, '', { ...right, forum_topic_reopened: {} })
  expect((await h.rest(`/api/projects/${target.projectId}/archive`, 'POST')).ok).toBe(true)
  const archived = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    298,
    '/cowoo@FixtureWooBot archived project',
    right
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(archived))
  expect(h.runTurn).toHaveBeenCalledTimes(2)
  expect(h.threadId(forum, 'topic:61')).toBe(target.id)
  await h.snapshot(`/bindings/${b.id}?expectedRevision=${b.revision}`, 'DELETE')
  const unlinked = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    299,
    '/cowoo@FixtureWooBot unlinked topic',
    right
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(unlinked))
  expect(h.threadId(forum, 'topic:61')).toBeUndefined()
  expect(h.runTurn).toHaveBeenCalledTimes(2)
})

it.each(['bot left', 'group moved', 'send reports migration'] as const)(
  'invalidates queued replies in both projects when the forum %s',
  async (scenario) => {
    const reply = Promise.withResolvers<string>()
    const h = await harness({ answer: () => reply.promise })
    try {
      const bot = await h.configureBot('woo')
      await h.pair(bot)
      const legacy = await h.bind(bot, forum)
      const left = { ...typeTopic, message_thread_id: 62 }
      const right = { ...typeTopic, message_thread_id: 63 }
      h.fixture.message(
        h.wooToken,
        forum,
        owner,
        310,
        `/bind@FixtureWooBot project:${h.project.project.id}`,
        left
      )
      h.fixture.message(
        h.wooToken,
        forum,
        owner,
        311,
        `/bind@FixtureWooBot project:${h.other.project.id}`,
        right
      )
      await waitFor(async () => expect((await h.snapshot()).bindings).toHaveLength(3))
      h.fixture.message(h.wooToken, forum, owner, 312, '/cowoo@FixtureWooBot slow left task', left)
      h.fixture.message(
        h.wooToken,
        forum,
        owner,
        313,
        '/cowoo@FixtureWooBot slow right task',
        right
      )
      await waitFor(() => expect(h.runTurn).toHaveBeenCalledTimes(2))
      const response = 'Blocked delayed reply'
      if (scenario === 'bot left') {
        h.fixture.push(h.wooToken, {
          my_chat_member: {
            chat: forum,
            new_chat_member: {
              status: 'left',
              user: { id: wooTelegramId, first_name: 'Woo', is_bot: true }
            }
          }
        })
      } else if (scenario === 'group moved') {
        h.fixture.message(h.wooToken, forum, owner, 314, '', { migrate_to_chat_id: -100999 })
      } else {
        h.fixture.failNextSend(wooTelegramId, 'migrated')
        reply.resolve(response)
      }
      await waitFor(async () => {
        const { bindings } = await h.snapshot()
        expect(bindings.some(({ id }) => id === legacy.id)).toBe(true)
        for (const binding of bindings) {
          if (scenario === 'bot left')
            expect(binding.bots).toContainEqual({
              botId: bot,
              enabled: false,
              membership: 'not_member'
            })
          else expect(binding.issue?.code).toBe('group_unavailable')
        }
      })
      reply.resolve(response)
      await waitFor(async () => {
        const replies = await Promise.all([
          h.deliveries(h.threadId(forum, 'topic:62')!),
          h.deliveries(h.threadId(forum, 'topic:63')!)
        ])
        expect(
          replies
            .flat()
            .map(({ status }) => status)
            .toSorted()
        ).toEqual(['cancelled', scenario === 'send reports migration' ? 'failed' : 'cancelled'])
      })
      expect(
        h.fixture.accepted.some(({ body }) => String(body.text).includes('Blocked delayed reply'))
      ).toBe(false)
    } finally {
      reply.resolve('Release fixture')
    }
  }
)

it('attempts one salute per accepted addressed message and routes even when Telegram rejects it', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, forum)
  const topic = { ...typeTopic, message_thread_id: 46 }
  h.fixture.failNextReaction(wooTelegramId)
  const task = '@FixtureWooBot check status'
  const mention = {
    ...topic,
    entities: [{ type: 'mention', offset: 0, length: '@FixtureWooBot'.length }]
  }
  const update = h.fixture.message(h.wooToken, forum, owner, 271, task, mention)
  h.fixture.replayUpdate(h.wooToken, update)
  await h.waitForDelivery(() => h.threadId(forum, 'topic:46'), 271)
  await waitFor(() =>
    expect(h.logs).toContainEqual({ event: 'telegram_reaction_failed', code: 'reaction' })
  )

  h.fixture.message(h.wooToken, forum, owner, 271, task, mention)
  h.fixture.message(h.wooToken, forum, owner, 272, 'unaddressed message', topic)
  h.fixture.message(h.wooToken, forum, guest, 273, '/cowoo@FixtureWooBot unauthorized', topic)
  h.fixture.message(h.wooToken, forum, owner, 274, '/cowoo@OtherBot elsewhere', topic)
  h.fixture.message(h.wooToken, forum, owner, 275, '/cowoo@FixtureWooBot another task', topic)
  await h.waitForDelivery(() => h.threadId(forum, 'topic:46'), 275)
  const reactions = h.fixture.calls.filter(
    ({ method, body }) => method === 'setMessageReaction' && Number(body.message_id) >= 271
  )
  expect(reactions).toEqual(
    [271, 275].map((id) => ({
      botId: wooTelegramId,
      method: 'setMessageReaction',
      body: {
        chat_id: String(forum.id),
        message_id: id,
        reaction: [{ type: 'emoji', emoji: '🫡' }]
      }
    }))
  )
  expect(h.runTurn).toHaveBeenCalledTimes(2)
})

it('protects local management, sanitizes credentials and explicitly switches a webhook to polling', async () => {
  const h = await harness({ webhook: true })
  const invalid = await h.request('/bots', 'POST', {
    role: 'woo',
    token: '999:fixture-unrecognized'
  })
  expect(invalid.status).toBe(400)
  expect(await invalid.text()).not.toContain('fixture-unrecognized')
  const botId = await h.configureBot('woo')
  const initial = await h.snapshot()
  expect(initial.bots[0]).toMatchObject({
    id: botId,
    status: 'webhook_conflict',
    issue: { code: 'webhook_conflict' }
  })
  expect(
    h.fixture.calls.some(({ method }) => method === 'getUpdates' || method === 'deleteWebhook')
  ).toBe(false)
  const stored = h.readDatabase((db) =>
    db.prepare('SELECT token_ciphertext FROM telegram_bots WHERE id = ?').get(botId)
  )
  expect(JSON.stringify(stored)).not.toContain(h.wooToken)
  const scoped = h.credentials.issue(
    {
      projectId: h.project.project.id,
      threadId: 'fixture-thread',
      agentId: h.member.id,
      sourceMessageId: 'fixture-turn'
    },
    false,
    new AbortController().signal
  )
  expect((await h.rest(apiPath, 'GET', undefined, scoped)).status).toBe(403)
  expect((await h.rest(`${apiPath}/pairings`, 'POST', { botId }, scoped)).status).toBe(403)
  const duplicate = await h.request('/bots', 'POST', {
    role: 'agent',
    agentId: h.member.id,
    token: h.wooToken
  })
  expect(duplicate.status).toBe(409)
  expect(await duplicate.json()).toMatchObject({ error: { code: 'duplicate_bot' } })
  await h.snapshot(`/bots/${botId}/switch-to-polling`, 'POST')
  await waitFor(async () => expect((await h.snapshot()).bots[0]?.status).toBe('connected'))
  expect(h.fixture.calls.find(({ method }) => method === 'deleteWebhook')?.body).toEqual({
    drop_pending_updates: false
  })
  expect(JSON.stringify([h.events, h.logs])).not.toContain(h.wooToken)
  const revision = (await h.snapshot()).revision
  await h.stop()
  await h.start()
  expect((await h.snapshot()).revision).toBeGreaterThan(revision)
})

it('connects an existing group from a verified selection, binds once, and replies to the original request', async () => {
  const h = await harness()
  const wooBot = await h.configureBot('woo')
  const memberBot = await h.configureBot('agent')
  await h.pair(wooBot)
  const binding = await h.bind(wooBot, group)
  expect(binding.projectId).toBe(h.project.project.id)
  expect(h.threadId(group)).toBeUndefined()
  await h.snapshot(`/bindings/${binding.id}/bots/${memberBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  const ignored = h.fixture.message(
    h.wooToken,
    group,
    guest,
    300,
    '/cowoo@FixtureWooBot unauthorized'
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(ignored))
  expect(h.threadId(group)).toBeUndefined()
  const mention = '@FixtureWooBot check login'
  const entities = [{ type: 'mention', offset: 0, length: '@FixtureWooBot'.length }]
  h.fixture.message(h.wooToken, group, owner, 301, mention, { entities })
  h.fixture.message(h.agentToken, group, owner, 301, mention, { entities })
  const original = await h.waitForDelivery(() => h.threadId(group), 301)
  expect(
    h.fixture.accepted.find(({ messageId }) => messageId === Number(original.externalMessageIds[0]))
  ).toMatchObject({
    botId: wooTelegramId,
    body: { chat_id: String(group.id), reply_parameters: { message_id: 301 } }
  })
  expect(h.runTurn.mock.calls[0]?.[0].permissionMode).toBe('full-access')
  expect(
    h.readDatabase((db) => new TelegramRequestStore(db).get(original.requestMessageId))
  ).toMatchObject({ ownerElevationPending: false })
  h.fixture.message(h.agentToken, group, owner, 302, '/cowoo@FixtureAgentBot check logout')
  const direct = await h.waitForDelivery(() => h.threadId(group), 302)
  expect(direct.threadId).toBe(original.threadId)
  expect(direct.sendingBotId).toBe(memberBot)
  expect(h.runTurn).toHaveBeenCalledTimes(2)
  expect(h.runTurn.mock.calls[1]?.[0].permissionMode).toBe('full-access')
  expect(
    h.events.some(
      (event) =>
        event.kind === 'telegram_connector_updated' &&
        event.overview.bindings.some(({ id }) => id === binding.id)
    )
  ).toBe(true)
  await h.stop()
  await h.start()
  const replay = h.fixture.message(h.wooToken, group, owner, 301, mention, { entities })
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(replay))
  expect(h.runTurn).toHaveBeenCalledTimes(2)
  expect(h.threadId(group)).toBe(original.threadId)
})

it('preserves a conflicting binding until a revision-checked rebind and revokes access with that binding', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const binding = await h.bind(bot, group)
  const conflict = async (messageId: number) => {
    const request = await h.startBind(bot, h.other.project.id)
    h.fixture.message(h.wooToken, group, owner, messageId, request.bindCommand)
    await waitFor(async () =>
      expect(
        (await h.snapshot()).bindingRequests.find(({ id }) => id === request.requestId)
      ).toMatchObject({
        status: 'conflict',
        bindingId: binding.id,
        issue: { code: 'already_bound' }
      })
    )
    return request
  }
  const cancelled = await conflict(410)
  expect(
    (await h.snapshot(`/binding-requests/${cancelled.requestId}`, 'DELETE')).bindingRequests.find(
      ({ id }) => id === cancelled.requestId
    )?.status
  ).toBe('cancelled')
  const committed = await conflict(411)
  expect(
    (
      await h.request(`/bindings/${binding.id}`, 'PATCH', {
        expectedRevision: 1,
        projectId: h.other.project.id
      })
    ).status
  ).toBe(409)
  h.fixture.message(h.wooToken, group, guest, 412, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))
  const joinRequest = (await h.snapshot()).joinRequests[0]!
  await h.snapshot(`/join-requests/${joinRequest.id}/decision`, 'POST', { decision: 'approve' })
  h.fixture.message(h.wooToken, group, secondGuest, 414, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(2))
  const result = await h.snapshot(`/bindings/${binding.id}`, 'PATCH', {
    expectedRevision: 1,
    projectId: h.other.project.id,
    confirmRebind: true
  })
  expect(result.bindings[0]).toMatchObject({
    id: binding.id,
    projectId: h.other.project.id,
    revision: 2
  })
  expect(result.bindingRequests.find(({ id }) => id === committed.requestId)?.status).toBe('bound')
  expect(result.grants).toEqual([])
  h.fixture.message(h.wooToken, group, secondGuest, 415, '/join@FixtureWooBot')
  const oldApproval = joinReply(group, 414, secondGuest)
  h.fixture.message(h.wooToken, group, owner, 416, '/approve@FixtureWooBot', oldApproval)
  const replay = h.fixture.message(h.wooToken, group, owner, 417, committed.bindCommand)
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(replay))
  const later = await h.snapshot()
  expect(later.bindings).toHaveLength(1)
  expect(later.grants).toEqual([])
  expect(later.joinRequests).toMatchObject([
    {
      status: 'pending',
      source: { messageId: '415', bindingRevision: 2 }
    }
  ])
  const disconnected = await h.snapshot(`/bindings/${binding.id}?expectedRevision=2`, 'DELETE')
  expect(disconnected.bindings).toEqual([])
  const unbound = h.fixture.message(
    h.wooToken,
    group,
    owner,
    418,
    '/approve@FixtureWooBot',
    joinReply(group, 415, secondGuest)
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(unbound))
  expect((await h.snapshot()).grants).toEqual([])
  expect(h.runTurn).not.toHaveBeenCalled()
})

it('approves only the exact join request from a paired owner reply and keeps group tasks in Ask', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.configureWoo()
  await h.pair(bot)
  const binding = await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, guest, 421, '/join@FixtureWooBot')
  h.fixture.message(h.wooToken, group, secondGuest, 422, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(2))
  const reply = joinReply(group, 421)
  const approve = '/approve@FixtureWooBot'
  h.fixture.message(h.wooToken, group, owner, 423, approve, {
    ...reply,
    entities: [{ type: 'bot_command', offset: 0, length: approve.length }]
  })
  await waitFor(() =>
    expect(
      h.events.some(
        (event) =>
          event.kind === 'telegram_connector_updated' &&
          event.overview.grants.some(
            (grant) => grant.bindingId === binding.id && grant.user.userId === String(guest.id)
          ) &&
          event.overview.joinRequests.some(
            (request) => request.source.messageId === '421' && request.status === 'approved'
          )
      )
    ).toBe(true)
  )
  await waitFor(() =>
    expect(h.fixture.accepted).toMatchObject([
      {
        botId: wooTelegramId,
        body: {
          chat_id: String(group.id),
          reply_parameters: { message_id: 423 },
          text: 'Group access approved.'
        }
      }
    ])
  )
  const approved = await h.snapshot()
  expect(approved.grants).toMatchObject([
    { bindingId: binding.id, user: { userId: String(guest.id) } }
  ])
  expect(approved.joinRequests).toMatchObject([
    { status: 'pending', source: { messageId: '422' } },
    { status: 'approved', source: { messageId: '421', botId: bot } }
  ])
  h.fixture.message(h.wooToken, group, owner, 424, approve, reply)
  const forbidden = h.fixture.message(
    h.wooToken,
    { id: guest.id, type: 'private' },
    guest,
    425,
    'Private request'
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(forbidden))
  expect((await h.snapshot()).grants).toEqual(approved.grants)
  expect(h.runTurn).not.toHaveBeenCalled()

  h.fixture.message(h.wooToken, group, guest, 426, '/cowoo@FixtureWooBot Authorized task')
  await h.waitForDelivery(() => h.threadId(group), 426)
  expect(h.runTurn).toHaveBeenCalledTimes(1)
  expect(h.runTurn.mock.calls[0]?.[0].permissionMode).toBe('ask')
  await h.snapshot(`/bindings/${binding.id}/grants/${guest.id}`, 'DELETE')
  const revoked = h.fixture.message(h.wooToken, group, owner, 427, approve, reply)
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(revoked))
  expect((await h.snapshot()).grants).toEqual([])
})

it('requires the paired sender and an exact reply from the enabled bot in the original topic', async () => {
  const h = await harness()
  const wooBot = await h.configureBot('woo')
  const memberBot = await h.configureBot('agent')
  await h.configureWoo()
  await h.pair(wooBot)
  const binding = await h.bind(wooBot, forum)
  await h.bind(wooBot, group)
  await h.snapshot(`/bindings/${binding.id}/bots/${memberBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  const topic = { ...typeTopic, message_thread_id: 57 }
  const joinMessageId = 431
  h.fixture.message(h.wooToken, forum, guest, joinMessageId, '/join@FixtureWooBot', topic)
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))

  const approve = '/approve@FixtureWooBot'
  const reply = { ...topic, ...joinReply(forum, joinMessageId) }
  h.fixture.message(h.wooToken, forum, { ...owner, id: guest.id }, 432, approve, reply)
  h.fixture.message(h.wooToken, forum, owner, 433, approve, { ...reply, sender_chat: forum })
  h.fixture.message(h.wooToken, forum, owner, 434, `${approve} ${guest.id}`, reply)
  h.fixture.message(h.wooToken, forum, owner, 435, '/approve', reply)
  h.fixture.message(h.wooToken, forum, owner, 436, approve, topic)
  h.fixture.message(h.wooToken, forum, owner, 437, approve, { ...reply, message_thread_id: 58 })
  h.fixture.message(h.wooToken, group, owner, 438, approve, joinReply(group, joinMessageId))
  h.fixture.message(h.wooToken, group, owner, 439, approve, {
    external_reply: {
      origin: { type: 'user', date: reply.reply_to_message.date, sender_user: guest },
      chat: forum,
      message_id: joinMessageId
    }
  })
  h.fixture.message(h.agentToken, forum, owner, 440, approve, reply)
  const wrongBot = h.fixture.message(
    h.agentToken,
    forum,
    owner,
    441,
    '/approve@FixtureAgentBot',
    reply
  )
  const privateCommand = h.fixture.message(h.wooToken, ownerChat, owner, 442, approve)
  await waitFor(() => {
    expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(privateCommand)
    expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(wrongBot)
  })
  const botPath = `/bindings/${binding.id}/bots/${wooBot}`
  await h.snapshot(botPath, 'PUT', { expectedRevision: binding.revision, enabled: false })
  const disabled = h.fixture.message(h.wooToken, forum, owner, 443, approve, reply)
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(disabled))
  expect((await h.snapshot()).grants).toEqual([])
  expect((await h.snapshot()).joinRequests).toMatchObject([{ status: 'pending' }])
  expect(h.runTurn).not.toHaveBeenCalled()

  await h.snapshot(botPath, 'PUT', { expectedRevision: binding.revision, enabled: true })
  h.fixture.message(h.wooToken, forum, owner, 444, approve, reply)
  await waitFor(async () =>
    expect((await h.snapshot()).grants).toMatchObject([
      { bindingId: binding.id, user: { userId: String(guest.id) } }
    ])
  )
  await waitFor(() =>
    expect(
      h.fixture.accepted.find((item) => item.body.text === 'Group access approved.')
    ).toMatchObject({
      botId: wooTelegramId,
      body: {
        chat_id: String(forum.id),
        message_thread_id: 57,
        reply_parameters: { message_id: 444 }
      }
    })
  )
})

it('opens Woo private chat on pairing confirmation with the legacy database flag still false', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.configureWoo()
  const path = `/bots/${bot}`
  const legacySettings = () =>
    h.readDatabase((db) =>
      db.prepare('SELECT private_enabled, generation FROM telegram_bots WHERE id = ?').get(bot)
    )
  expect(legacySettings()).toMatchObject({ private_enabled: 0 })
  const pairing = await h.preparePairing(bot)
  const awaiting = await h.snapshot(path, 'PATCH', { privateChatEnabled: true })
  expect(awaiting.owner).toBeNull()
  expect(awaiting.bots[0]?.privateChatEnabled).toBe(false)
  const before = h.fixture.message(h.wooToken, ownerChat, owner, 491, 'Before confirmation')
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(before))
  expect(h.runTurn).not.toHaveBeenCalled()

  const confirmed = await h.snapshot(`/pairings/${pairing}/confirm`, 'POST')
  expect(confirmed.bots[0]?.privateChatEnabled).toBe(true)
  await waitFor(() =>
    expect(
      h.events.some(
        (event) =>
          event.kind === 'telegram_connector_updated' &&
          event.overview.revision === confirmed.revision &&
          event.overview.bots[0]?.privateChatEnabled === true
      )
    ).toBe(true)
  )
  await h.stop()
  await h.start()
  const saved = legacySettings()
  expect(saved).toMatchObject({ private_enabled: 0 })
  const patched = await h.snapshot(path, 'PATCH', { privateChatEnabled: false })
  expect(patched.bots[0]?.privateChatEnabled).toBe(true)
  expect(legacySettings()).toEqual(saved)

  h.fixture.message(h.wooToken, { id: guest.id, type: 'private' }, guest, 492, 'Other account')
  h.fixture.message(h.wooToken, ownerChat, guest, 493, 'Mismatched sender')
  h.fixture.message(h.wooToken, ownerChat, owner, 494, 'After confirmation')
  const delivery = await h.waitForDelivery(() => WOO_THREAD_ID, 494)
  expect(delivery.sendingBotId).toBe(bot)
  expect(h.runTurn).toHaveBeenCalledTimes(1)
  expect(h.runTurn.mock.calls[0]?.[0].permissionMode).toBe('full-access')
  expect(h.fixture.accepted).toMatchObject([
    {
      botId: wooTelegramId,
      body: { chat_id: String(owner.id), reply_parameters: { message_id: 494 } }
    }
  ])
})

it('isolates General, named topics, Woo private chat, member private chat, and desktop messages', async () => {
  const h = await harness()
  const wooBot = await h.configureBot('woo')
  const memberBot = await h.configureBot('agent')
  await h.pair(wooBot)
  await h.configureWoo()
  const binding = await h.bind(wooBot, forum)
  await h.snapshot(`/bindings/${binding.id}/bots/${memberBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  h.fixture.message(h.wooToken, forum, owner, 501, '/cowoo@FixtureWooBot General')
  h.fixture.message(h.wooToken, forum, owner, 502, '/cowoo@FixtureWooBot One topic', {
    ...typeTopic,
    message_thread_id: 55
  })
  h.fixture.message(h.agentToken, forum, owner, 503, '/cowoo@FixtureAgentBot Other topic', {
    ...typeTopic,
    message_thread_id: 65
  })
  const general = await h.waitForDelivery(() => h.threadId(forum, 'general'), 501)
  const first = await h.waitForDelivery(() => h.threadId(forum, 'topic:55'), 502)
  const second = await h.waitForDelivery(() => h.threadId(forum, 'topic:65'), 503)
  expect(new Set([general.threadId, first.threadId, second.threadId]).size).toBe(3)
  for (const [delivery, topicId] of [
    [general, undefined],
    [first, 55],
    [second, 65]
  ] as const) {
    const send = h.fixture.accepted.find(
      ({ messageId }) => String(messageId) === delivery.externalMessageIds[0]
    )
    expect(send?.body.message_thread_id).toBe(topicId)
  }
  h.fixture.message(h.wooToken, ownerChat, owner, 504, 'Private Woo request')
  h.fixture.message(h.agentToken, ownerChat, owner, 504, '/fullaccess Private member request')
  const forbidden = h.fixture.message(
    h.agentToken,
    { id: guest.id, type: 'private' },
    guest,
    505,
    'Forbidden private request'
  )
  await h.waitForDelivery(() => WOO_THREAD_ID, 504)
  const memberThread = () =>
    h.readDatabase(
      (db) =>
        (
          db.prepare('SELECT id FROM threads WHERE direct_agent_id = ?').get(h.member.id) as
            | { id: string }
            | undefined
        )?.id
    )
  const privateMember = await h.waitForDelivery(memberThread, 504)
  expect(privateMember.sendingBotId).toBe(memberBot)
  await waitFor(() => expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(forbidden))
  expect(h.runTurn.mock.calls.slice(0, 5).map(([input]) => input.permissionMode)).toEqual(
    Array(5).fill('full-access')
  )
  expect(
    h.readDatabase((db) => new TelegramRequestStore(db).get(privateMember.requestMessageId))
  ).toMatchObject({ text: 'Private member request' })
  const outCount = h.fixture.accepted.length
  expect((await h.rest('/api/woo/messages', 'POST', { content: 'Desktop only' })).status).toBe(201)
  await waitFor(async () => {
    const { messages } = await (await h.rest('/api/woo/messages')).json()
    const desktop = messages.find(({ content }: { content: string }) => content === 'Desktop only')
    expect(
      messages.some(
        ({ replyToMessageId, status }: { replyToMessageId: string; status: string }) =>
          replyToMessageId === desktop?.id && status === 'done'
      )
    ).toBe(true)
  })
  expect(h.fixture.accepted).toHaveLength(outCount)
  expect(h.runTurn).toHaveBeenCalledTimes(6)
  expect(h.runTurn.mock.calls[5]?.[0].permissionMode).toBe('ask')
})

it('requires a global member bot to retain its default project membership for private requests', async () => {
  const h = await harness()
  const projectId = h.project.project.id
  const member = h.readDatabase((db) => {
    const repository = new ProjectRepository(db, resolveCowooPaths(h.home))
    return repository.createAgent({
      scope: 'global',
      projectId: null,
      name: 'Global Builder',
      engine: 'claude',
      model: null,
      config: {}
    })
  })
  const bot = await h.configureBot('agent', member.id)
  await h.pair(bot, h.agentToken)
  const unavailable = await h.request(`/bots/${bot}`, 'PATCH', { defaultProjectId: projectId })
  expect(unavailable.status).toBe(400)
  expect(await unavailable.json()).toMatchObject({ error: { code: 'project_unavailable' } })
  h.readDatabase((db) =>
    db.prepare('INSERT INTO project_global_agents VALUES (?, ?, 0)').run(projectId, member.id)
  )
  await h.snapshot(`/bots/${bot}`, 'PATCH', { defaultProjectId: projectId })

  const engine = pauseBeforeEngine()
  try {
    h.fixture.message(h.agentToken, ownerChat, owner, 506, 'Run in the default project')
    await engine.waitUntilPaused()
    h.readDatabase((db) =>
      db
        .prepare('DELETE FROM project_global_agents WHERE project_id = ? AND agent_id = ?')
        .run(projectId, member.id)
    )
  } finally {
    engine.resume()
  }
  const memberThread = () =>
    h.readDatabase((db) => {
      const row = db
        .prepare('SELECT id FROM threads WHERE project_id = ? AND direct_agent_id = ?')
        .get(projectId, member.id)
      return row?.id as string | undefined
    })
  const delivery = await h.waitForDelivery(memberThread, 506, 'failed')
  expect(delivery.sentParts).toBe(0)
  expect(h.runTurn).not.toHaveBeenCalled()
  expect(h.fixture.accepted).toHaveLength(0)
})

it('runs the paired owner alias immediately and keeps an approved account with the same name in Ask', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const binding = await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, owner, 601, '/fullaccess@FixtureWooBot run owner task')
  await h.waitForDelivery(() => h.threadId(group), 601)
  expect(h.runTurn.mock.calls[0]?.[0]).toMatchObject({ permissionMode: 'full-access' })
  h.fixture.message(h.wooToken, group, guest, 603, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))
  const joinRequest = (await h.snapshot()).joinRequests[0]!
  await h.snapshot(`/join-requests/${joinRequest.id}/decision`, 'POST', { decision: 'approve' })
  const lookalike = { ...guest, first_name: owner.first_name }
  h.fixture.message(h.wooToken, group, owner, 602, '/cowoo@FixtureWooBot sent as a channel', {
    sender_chat: group
  })
  const ignored = h.fixture.message(
    h.wooToken,
    group,
    lookalike,
    604,
    '/fullaccess@FixtureWooBot restricted task'
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(ignored))
  expect(h.runTurn).toHaveBeenCalledTimes(1)
  expect((await h.snapshot()).fullAccessRequests).toEqual([])
  h.fixture.message(h.wooToken, group, lookalike, 605, '/cowoo@FixtureWooBot authorized task')
  await h.waitForDelivery(() => h.threadId(group), 605)
  expect(h.runTurn.mock.calls[1]?.[0].permissionMode).toBe('ask')
  await h.snapshot(`/bindings/${binding.id}/grants/${guest.id}`, 'DELETE')
  const revoked = h.fixture.message(
    h.wooToken,
    group,
    guest,
    606,
    '/cowoo@FixtureWooBot rejected task'
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(revoked))
  expect(h.runTurn).toHaveBeenCalledTimes(2)
})

it('preserves a legacy pending task across migration and runs it only after explicit approval', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, owner, 607, '/cowoo@FixtureWooBot create a group thread')
  const delivery = await h.waitForDelivery(() => h.threadId(group), 607)
  const approvalId = randomUUID()
  await h.stop()
  h.readDatabase((db) => {
    const requests = new TelegramRequestStore(db)
    const template = requests.get(delivery.requestMessageId)!
    expect(
      requests.insert({
        ...template,
        id: approvalId,
        source: { ...template.source, messageId: '608' },
        text: 'Legacy task awaiting explicit approval',
        ownerElevationPending: false,
        state: 'waiting',
        approvalStatus: 'pending',
        approvalExpiresAt: Date.now() + 60_000,
        responseMessageId: null
      })
    ).toBe(true)
    db.exec(`ALTER TABLE telegram_requests DROP COLUMN owner_elevation_pending;
      DELETE FROM schema_migrations WHERE version = 68;`)
  })
  await h.start()
  const duplicate = h.fixture.message(
    h.wooToken,
    group,
    owner,
    608,
    '/fullaccess@FixtureWooBot Legacy task awaiting explicit approval'
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(duplicate))
  expect((await h.snapshot()).fullAccessRequests).toMatchObject([
    { id: approvalId, status: 'pending' }
  ])
  expect(h.runTurn).toHaveBeenCalledTimes(1)
  await h.snapshot(`/full-access-requests/${approvalId}/decision`, 'POST', { decision: 'approve' })
  await h.waitForDelivery(() => h.threadId(group), 608)
  expect(h.runTurn.mock.calls[1]?.[0].permissionMode).toBe('full-access')
  expect((await h.snapshot()).fullAccessRequests).toMatchObject([
    { id: approvalId, status: 'consumed' }
  ])
  const repeat = await h.request(`/full-access-requests/${approvalId}/decision`, 'POST', {
    decision: 'approve'
  })
  expect(repeat.status).toBe(404)
})

it.each(['group', 'private'] as const)(
  'rejects an old pairing before the %s engine starts even if the same account pairs again',
  async (chatType) => {
    const h = await harness()
    const bot = await h.configureBot('woo')
    await h.pair(bot)
    if (chatType === 'group') await h.bind(bot, group)
    else await h.configureWoo()
    const engine = pauseBeforeEngine()
    const chat = chatType === 'group' ? group : ownerChat
    try {
      h.fixture.message(h.wooToken, chat, owner, 609, '/fullaccess@FixtureWooBot wait to launch')
      await engine.waitUntilPaused()
      expect(h.runTurn).not.toHaveBeenCalled()
      const revoked = await h.snapshot('/owner', 'DELETE')
      expect(revoked.owner).toBeNull()
      expect(revoked.bots[0]?.privateChatEnabled).toBe(false)
      expect((await h.pair(bot)).bots[0]?.privateChatEnabled).toBe(true)
    } finally {
      engine.resume()
    }
    const threadId = () => (chatType === 'group' ? h.threadId(group) : WOO_THREAD_ID)
    const delivery = await h.waitForDelivery(threadId, 609, 'failed')
    expect(delivery.sentParts).toBe(0)
    expect(h.runTurn).not.toHaveBeenCalled()
    expect(h.fixture.accepted).toHaveLength(0)
  }
)

it.each(['disabled', 'invalid_token'] as const)(
  'rejects a queued Woo private request when the bot becomes %s before engine start',
  async (status) => {
    const h = await harness()
    const bot = await h.configureBot('woo')
    await h.configureWoo()
    await h.pair(bot)
    const engine = pauseBeforeEngine()
    try {
      h.fixture.message(h.wooToken, ownerChat, owner, 610, 'Wait for engine')
      await engine.waitUntilPaused()
      if (status === 'disabled')
        await h.snapshot(`/bots/${bot}`, 'PATCH', { enabled: false, privateChatEnabled: true })
      else h.fixture.invalidate(h.wooToken)
      await waitFor(async () =>
        expect((await h.snapshot()).bots[0]).toMatchObject({
          status,
          privateChatEnabled: false
        })
      )
    } finally {
      engine.resume()
    }
    const delivery = await h.waitForDelivery(() => WOO_THREAD_ID, 610, 'failed')
    expect(delivery.sentParts).toBe(0)
    expect(h.runTurn).not.toHaveBeenCalled()
    expect(h.fixture.accepted).toHaveLength(0)
  }
)

it('retries a confirmed rate limit, falls back on explicit rejection, and does not retry an ambiguous send', async () => {
  const h = await harness()
  const wooBot = await h.configureBot('woo')
  const leadBot = await h.configureBot('agent', h.project.manager.id)
  await h.pair(wooBot)
  const binding = await h.bind(wooBot, group)
  await h.snapshot(`/bindings/${binding.id}/bots/${leadBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  h.fixture.failNextSend(agentTelegramId, 'rate_limited')
  h.fixture.failNextSend(agentTelegramId, 'blocked')
  h.fixture.message(h.wooToken, group, owner, 701, '/cowoo@FixtureWooBot try member then ingress')
  await h.waitForDelivery(() => h.threadId(group), 701, 'rate_limited')
  const fallback = await h.waitForDelivery(() => h.threadId(group), 701)
  expect(fallback.sendingBotId).toBe(wooBot)
  expect(h.fixture.accepted[0]?.body.text).toMatch(/: Fixture reply$/)
  await h.snapshot(`/bindings/${binding.id}/bots/${leadBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  h.fixture.failNextSend(agentTelegramId, 'unknown')
  h.fixture.message(h.wooToken, group, owner, 702, '/cowoo@FixtureWooBot fail ambiguously')
  await h.waitForDelivery(() => h.threadId(group), 702, 'uncertain')
  const calls = h.fixture.calls.filter(({ method }) => method === 'sendMessage').length
  await h.stop()
  await h.start()
  const afterRestart = await h.waitForDelivery(() => h.threadId(group), 702, 'uncertain')
  expect(afterRestart.issue?.code).toBe('delivery_uncertain')
  expect(h.fixture.calls.filter(({ method }) => method === 'sendMessage')).toHaveLength(calls)
  expect(() =>
    TelegramConnectorOverviewSchema.parse(
      h.events.find((event) => event.kind === 'telegram_connector_updated')?.overview
    )
  ).not.toThrow()
})

it('cancels delivery when group access is revoked while the agent is still producing its reply', async () => {
  const reply = Promise.withResolvers<string>()
  const h = await harness({ answer: () => reply.promise })
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const binding = await h.bind(bot, group)
  try {
    h.fixture.message(h.wooToken, group, guest, 801, '/join@FixtureWooBot')
    await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))
    const request = (await h.snapshot()).joinRequests[0]!
    await h.snapshot(`/join-requests/${request.id}/decision`, 'POST', { decision: 'approve' })
    h.fixture.message(h.wooToken, group, guest, 802, '/cowoo@FixtureWooBot hold the reply')
    await waitFor(() => expect(h.runTurn).toHaveBeenCalledTimes(1))
    await h.snapshot(`/bindings/${binding.id}/grants/${guest.id}`, 'DELETE')
  } finally {
    reply.resolve('Late public reply')
  }
  const cancelled = await h.waitForDelivery(() => h.threadId(group), 802, 'cancelled')
  expect(cancelled).toMatchObject({ sentParts: 0, issue: { code: 'binding_changed' } })
  expect(h.fixture.calls.filter(({ method }) => method === 'sendMessage')).toHaveLength(0)
})

it('cancels a queued rate-limit retry when group access is revoked before Telegram accepts it', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const binding = await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, guest, 901, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))
  const request = (await h.snapshot()).joinRequests[0]!
  await h.snapshot(`/join-requests/${request.id}/decision`, 'POST', { decision: 'approve' })
  h.fixture.failNextSend(wooTelegramId, 'rate_limited')
  h.fixture.message(h.wooToken, group, guest, 902, '/cowoo@FixtureWooBot queue the reply')
  const throttled = await h.waitForDelivery(() => h.threadId(group), 902, 'rate_limited')
  expect(throttled.externalMessageIds).toEqual([])
  await h.snapshot(`/bindings/${binding.id}/grants/${guest.id}`, 'DELETE')
  await h.waitForDelivery(() => h.threadId(group), 902, 'cancelled')
  h.fixture.message(
    h.wooToken,
    group,
    owner,
    903,
    '/cowoo@FixtureWooBot process the next authorized reply'
  )
  await h.waitForDelivery(() => h.threadId(group), 903)
  const oldAttempts = h.fixture.calls.filter(
    ({ method, body }) =>
      method === 'sendMessage' &&
      (body.reply_parameters as { message_id: number } | undefined)?.message_id === 902
  )
  expect(oldAttempts).toHaveLength(1)
  expect(h.fixture.accepted.map(({ body }) => body.reply_parameters)).toEqual([{ message_id: 903 }])
})

it('keeps a named topic mapping through renames and closes and follows only known bot replies', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, forum)
  const topic = { ...typeTopic, message_thread_id: 44 }
  h.fixture.message(h.wooToken, forum, owner, 1001, '', {
    ...topic,
    forum_topic_created: { name: 'Before' }
  })
  h.fixture.message(h.wooToken, forum, owner, 1002, '/cowoo@FixtureWooBot start work', topic)
  const first = await h.waitForDelivery(() => h.threadId(forum, 'topic:44'), 1002)
  h.fixture.message(h.wooToken, forum, owner, 1003, '', {
    ...topic,
    forum_topic_edited: { name: 'After' }
  })
  h.fixture.message(h.wooToken, forum, owner, 1004, 'follow up', {
    ...topic,
    reply_to_message: {
      message_id: Number(first.externalMessageIds[0]),
      from: { id: wooTelegramId, is_bot: true, first_name: 'Woo' }
    }
  })
  const followup = await h.waitForDelivery(() => h.threadId(forum, 'topic:44'), 1004)
  expect(followup).toMatchObject({ threadId: first.threadId, source: { topicTitle: 'After' } })
  const importedQuote = h.readDatabase((db) =>
    db.prepare('SELECT quote_json FROM messages WHERE id = ?').get(followup.requestMessageId)
  )
  expect(JSON.stringify(importedQuote)).toContain(first.responseMessageId)
  h.fixture.message(h.wooToken, forum, owner, 1005, '', { ...topic, forum_topic_closed: {} })
  const closed = h.fixture.message(
    h.wooToken,
    forum,
    owner,
    1006,
    '/cowoo@FixtureWooBot closed task',
    topic
  )
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(closed))
  expect(h.runTurn).toHaveBeenCalledTimes(2)
  expect((await h.snapshot()).bindings[0]?.issue?.code).toBe('topic_unavailable')
  h.fixture.message(h.wooToken, forum, owner, 1007, '', { ...topic, forum_topic_reopened: {} })
  h.fixture.message(h.wooToken, forum, owner, 1008, '/cowoo@FixtureWooBot reopened task', topic)
  expect((await h.waitForDelivery(() => h.threadId(forum, 'topic:44'), 1008)).threadId).toBe(
    first.threadId
  )
})

it('rejects a different project bot and isolates its credentials from the Woo Bot', async () => {
  const h = await harness()
  const wooBot = await h.configureBot('woo')
  const otherBot = await h.configureBot('agent', h.outsider.id)
  await h.pair(wooBot)
  const binding = await h.bind(wooBot, group)
  const enable = await h.request(`/bindings/${binding.id}/bots/${otherBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  expect(enable.status).toBe(409)
  expect(await enable.json()).toMatchObject({ error: { code: 'bot_unavailable' } })
  const foreign = h.fixture.message(
    h.agentToken,
    group,
    owner,
    1101,
    '/cowoo@FixtureAgentBot wrong project'
  )
  await waitFor(() => expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(foreign))
  expect(h.runTurn).not.toHaveBeenCalled()
  h.fixture.invalidate(h.agentToken)
  await waitFor(async () =>
    expect((await h.snapshot()).bots.find(({ id }) => id === otherBot)?.status).toBe(
      'invalid_token'
    )
  )
  h.fixture.message(h.wooToken, group, owner, 1102, '/cowoo@FixtureWooBot still connected')
  expect((await h.waitForDelivery(() => h.threadId(group), 1102)).sendingBotId).toBe(wooBot)
  expect(h.runTurn).toHaveBeenCalledTimes(1)
})

it('inherits paired owner engine permission through multiple handoffs with Ask-scoped Cowoo access', async () => {
  let index = 0
  const h = await harness({
    answer: async (input) => {
      const turn = index++
      if (turn === 0) {
        await postFromTurn(input, '/publications', {
          text: '<mention>@Builder</mention> inspect the build log'
        })
        return 'The inspection has started'
      }
      if (turn === 1) return '<mention>@Reviewer</mention> check the findings'
      return 'Delegated result in Cowoo'
    }
  })
  const reviewer = h.readDatabase((db) =>
    new ProjectRepository(db, resolveCowooPaths(h.home)).createAgent({
      scope: 'project',
      projectId: h.project.project.id,
      name: 'Reviewer',
      engine: 'claude',
      model: null,
      config: {}
    })
  )
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, owner, 1201, '/cowoo@FixtureWooBot inspect and delegate')
  await h.waitForDelivery(() => h.threadId(group), 1201)
  await waitFor(() =>
    expect(
      h.readDatabase((db) =>
        db
          .prepare(`SELECT 1 FROM messages
    WHERE sender_agent_id = ? AND content = 'Delegated result in Cowoo' AND turn_pending = 0`)
          .get(reviewer.id)
      )
    ).toBeTruthy()
  )
  expect(h.runTurn.mock.calls.map(([input]) => input.env?.['COWOO_AGENT_ID'])).toEqual([
    h.project.manager.id,
    h.member.id,
    reviewer.id
  ])
  expect(h.runTurn.mock.calls.map(([input]) => input.permissionMode)).toEqual([
    'full-access',
    'full-access',
    'full-access'
  ])
  expect(h.scopedPermissions).toEqual(['ask', 'ask', 'ask'])
  expect(h.fixture.accepted).toHaveLength(1)
  expect(h.fixture.accepted[0]?.body.text).not.toContain('Delegated result')
})

it('keeps a collaborator and their delegated turn in Ask', async () => {
  let assigned = false
  const h = await harness({
    answer: async (input) => {
      if (assigned) return 'Collaborator handoff finished'
      assigned = true
      await postFromTurn(input, '/publications', {
        text: '<mention>@Builder</mention> check the build'
      })
      return 'The build check has started'
    }
  })
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, group)
  h.fixture.message(h.wooToken, group, guest, 1210, '/join@FixtureWooBot')
  await waitFor(async () => expect((await h.snapshot()).joinRequests).toHaveLength(1))
  const [joinRequest] = (await h.snapshot()).joinRequests
  await h.snapshot(`/join-requests/${joinRequest!.id}/decision`, 'POST', { decision: 'approve' })
  h.fixture.message(h.wooToken, group, guest, 1211, '/cowoo@FixtureWooBot inspect and delegate')
  await h.waitForDelivery(() => h.threadId(group), 1211)
  await waitFor(() => expect(h.runTurn).toHaveBeenCalledTimes(2))
  expect(h.runTurn.mock.calls.map(([input]) => input.permissionMode)).toEqual(['ask', 'ask'])
})

it('drops a queued owner handoff elevation when a newer user turn starts', async () => {
  let assigned = false
  const h = await harness({
    answer: async (input) => {
      if (input.env?.['COWOO_AGENT_ID'] === h.member.id) return 'Prior handoff finished'
      if (assigned) return 'New desktop task finished'
      assigned = true
      await postFromTurn(input, '/publications', {
        text: '<mention>@Builder</mention> check the build'
      })
      return 'The build check has started'
    }
  })
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const original = ThreadArtifactService.prototype.onTurnStart
  vi.spyOn(ThreadArtifactService.prototype, 'onTurnStart').mockImplementation(async function (
    this: ThreadArtifactService,
    ...args
  ) {
    if (args[2] === h.member.id) {
      started.resolve()
      await release.promise
    }
    return original.apply(this, args)
  })
  try {
    const bot = await h.configureBot('woo')
    await h.pair(bot)
    await h.bind(bot, group)
    h.fixture.message(h.wooToken, group, owner, 1212, '/cowoo@FixtureWooBot inspect and delegate')
    const direct = await h.waitForDelivery(() => h.threadId(group), 1212)
    await started.promise
    const response = await h.rest(`/api/threads/${direct.threadId}/messages`, 'POST', {
      content: `<mention>@${h.project.manager.name}</mention> Start a new desktop task.`,
      targetAgentId: h.project.manager.id
    })
    expect(response.status, await response.text()).toBe(201)
  } finally {
    release.resolve()
  }
  await waitFor(() => expect(h.runTurn).toHaveBeenCalledTimes(3))
  const builder = h.runTurn.mock.calls.find(
    ([input]) => input.env?.['COWOO_AGENT_ID'] === h.member.id
  )
  expect(builder?.[0].permissionMode).toBe('ask')
  expect(h.runTurn.mock.calls[0]?.[0].permissionMode).toBe('full-access')
  expect(
    h.runTurn.mock.calls.find(([input]) => input.prompt.includes('Start a new desktop task.'))?.[0]
      .permissionMode
  ).toBe('ask')
})

it('keeps a cross-thread Woo dispatch in Ask after a paired owner’s Telegram private turn', async () => {
  let destination: { link: string; agentId: string }
  let dispatchStarted = false
  const h = await harness({
    answer: async ({ env }) => {
      if (env?.['COWOO_THREAD_ID'] !== WOO_THREAD_ID) return 'Project result'
      if (dispatchStarted) return 'Internal Woo update'
      dispatchStarted = true
      const post = (path: string, body: object) =>
        fetch(`${env['COWOO_DAEMON_URL']}${path}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env['COWOO_TURN_TOKEN']}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(body)
        })
      const inspected = await post('/api/woo/destinations/inspect', destination)
      expect(inspected.ok, await inspected.clone().text()).toBe(true)
      const { revision } = await inspected.json()
      const dispatched = await post('/api/woo/dispatches', {
        ...destination,
        text: 'Check the build',
        operationKey: 'telegram-woo-handoff',
        revision
      })
      expect(dispatched.ok, await dispatched.text()).toBe(true)
      return 'Assigned to Builder'
    }
  })
  destination = h.readDatabase((db) => {
    const repository = new ProjectRepository(db, resolveCowooPaths(h.home))
    repository.updateAgentConfig(h.member.id, { permissionMode: 'full-access' })
    const thread = repository.createThread({
      projectId: h.project.project.id,
      title: 'Dispatch target'
    })
    return { link: formatThreadLink(thread.projectId, thread.id), agentId: h.member.id }
  })
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.configureWoo()
  h.fixture.message(h.wooToken, ownerChat, owner, 1202, 'Assign the build check')
  await h.waitForDelivery(() => WOO_THREAD_ID, 1202)
  await waitFor(() =>
    expect(
      h.readDatabase((db) =>
        db
          .prepare(`SELECT 1 FROM messages WHERE sender_agent_id = ? AND content = 'Project result'
          AND turn_pending = 0`)
          .get(h.member.id)
      )
    ).toBeTruthy()
  )
  expect(h.runTurn.mock.calls[0]?.[0].permissionMode).toBe('full-access')
  const delegated = h.runTurn.mock.calls.findIndex(
    ([input]) => input.env?.['COWOO_AGENT_ID'] === h.member.id
  )
  expect(delegated).toBeGreaterThan(0)
  expect(h.runTurn.mock.calls[delegated]?.[0].permissionMode).toBe('ask')
  expect(h.scopedPermissions[delegated]).toBe('ask')
  expect(h.fixture.accepted).toHaveLength(1)
})

it('requests access from one bot and runs a new mention in Ask after its exact source is approved', async () => {
  const h = await harness()
  const wooBot = await h.configureBot('woo')
  const memberBot = await h.configureBot('agent')
  await h.pair(wooBot)
  const binding = await h.bind(wooBot, forum)
  await h.snapshot(`/bindings/${binding.id}/bots/${memberBot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  const text = '  🔎 @person ask @fIXTUREaGENTbOT to inspect this with @FixtureWooBot'
  const entities = ['@FixtureWooBot', '@fIXTUREaGENTbOT', '@person'].map((handle) => ({
    type: 'mention',
    offset: text.indexOf(handle),
    length: handle.length
  }))
  const topic = { ...typeTopic, message_thread_id: 72 }
  const message = { ...topic, entities }
  const otherUpdate = h.fixture.message(h.wooToken, forum, guest, 1301, text, message)
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(otherUpdate))
  expect((await h.snapshot()).joinRequests).toEqual([])

  h.fixture.message(h.agentToken, forum, guest, 1301, text, message)
  await waitFor(() =>
    expect(h.fixture.accepted).toMatchObject([
      {
        botId: agentTelegramId,
        body: {
          chat_id: String(forum.id),
          message_thread_id: 72,
          reply_parameters: { message_id: 1301 },
          text: 'Group access request submitted. Send your task again after approval.'
        }
      }
    ])
  )
  const pending = await h.snapshot()
  expect(pending.joinRequests).toMatchObject([
    {
      status: 'pending',
      bindingId: binding.id,
      requester: { userId: String(guest.id) },
      source: { botId: memberBot, messageId: '1301', topic: 'topic', messageThreadId: '72' }
    }
  ])
  h.fixture.message(h.agentToken, forum, guest, 1301, text, message)
  const repeat = h.fixture.message(h.agentToken, forum, guest, 1302, text, message)
  const otherTopic = h.fixture.message(h.wooToken, forum, guest, 1303, '@FixtureWooBot', {
    ...typeTopic,
    message_thread_id: 73,
    entities: [{ type: 'mention', offset: 0, length: '@FixtureWooBot'.length }]
  })
  await waitFor(() => {
    expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(repeat)
    expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(otherTopic)
  })
  expect((await h.snapshot()).joinRequests).toEqual(pending.joinRequests)
  expect(h.fixture.accepted).toHaveLength(1)
  expect(h.threadId(forum, 'topic:72')).toBeUndefined()
  expect(h.threadId(forum, 'topic:73')).toBeUndefined()
  expect(h.runTurn).not.toHaveBeenCalled()

  const approval = '/approve@FixtureAgentBot'
  const wrongReply = h.fixture.message(h.agentToken, forum, owner, 1304, approval, {
    ...topic,
    ...joinReply(forum, 1302, guest, text)
  })
  await waitFor(() => expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(wrongReply))
  expect((await h.snapshot()).grants).toEqual([])
  h.fixture.message(h.agentToken, forum, owner, 1305, approval, {
    ...topic,
    ...joinReply(forum, 1301, guest, text)
  })
  await waitFor(async () =>
    expect((await h.snapshot()).joinRequests).toMatchObject([
      {
        id: pending.joinRequests[0]!.id,
        status: 'approved'
      }
    ])
  )
  const replay = h.fixture.message(h.agentToken, forum, guest, 1301, text, message)
  await waitFor(() => expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(replay))
  expect(h.threadId(forum, 'topic:72')).toBeUndefined()
  expect(
    h.readDatabase((db) => db.prepare('SELECT 1 FROM telegram_requests').get())
  ).toBeUndefined()
  expect(h.runTurn).not.toHaveBeenCalled()

  h.fixture.message(h.wooToken, forum, guest, 1306, text, message)
  h.fixture.message(h.agentToken, forum, guest, 1306, text, message)
  const duplicate = h.fixture.message(h.agentToken, forum, guest, 1306, text, message)
  const delivered = await h.waitForDelivery(() => h.threadId(forum, 'topic:72'), 1306)
  await waitFor(() => expect(h.fixture.offset(h.agentToken)).toBeGreaterThan(duplicate))

  expect(h.runTurn).toHaveBeenCalledTimes(1)
  expect(h.runTurn.mock.calls[0]?.[0]).toMatchObject({
    permissionMode: 'ask',
    env: { COWOO_AGENT_ID: h.member.id }
  })
  const recorded = h.readDatabase((db) =>
    db.prepare('SELECT content FROM messages WHERE id = ?').get(delivered.requestMessageId)
  )
  expect(recorded?.content).toBe('🔎 @person ask  to inspect this with @FixtureWooBot')
  expect(delivered).toMatchObject({
    source: { botId: memberBot, topic: 'topic' },
    sendingBotId: memberBot
  })
  expect(
    h.fixture.accepted.filter(
      ({ body }) =>
        body.text === 'Group access request submitted. Send your task again after approval.'
    )
  ).toHaveLength(1)
  const taskReply = h.fixture.accepted.find(
    ({ messageId }) => String(messageId) === delivered.externalMessageIds[0]
  )
  expect(taskReply).toMatchObject({
    botId: agentTelegramId,
    body: {
      chat_id: String(forum.id),
      message_thread_id: 72,
      reply_parameters: { message_id: 1306 }
    }
  })
})

it('creates access requests for a bare authenticated mention and skips invalid mentions', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  await h.bind(bot, group)
  const handle = '@FixtureWooBot'
  const text = `${handle} inspect this`
  const entity = { type: 'mention', offset: 0, length: handle.length }
  const updates = [
    h.fixture.message(h.wooToken, forum, guest, 1402, text, { entities: [entity] }),
    h.fixture.message(h.wooToken, group, guest, 1403, text),
    h.fixture.message(h.wooToken, group, guest, 1404, text, {
      entities: [{ ...entity, type: 'code' }]
    }),
    h.fixture.message(h.wooToken, group, guest, 1405, '@OtherBot inspect this', {
      entities: [{ ...entity, length: '@OtherBot'.length }]
    }),
    h.fixture.message(h.wooToken, group, guest, 1406, `${handle}_other inspect this`, {
      entities: [entity]
    }),
    h.fixture.message(h.wooToken, group, guest, 1407, text, {
      entities: [{ ...entity, length: text.length + 1 }]
    }),
    h.fixture.message(h.wooToken, group, guest, 1408, text, {
      entities: [entity],
      sender_chat: group
    }),
    h.fixture.message(h.wooToken, group, { ...guest, is_bot: true }, 1409, text, {
      entities: [entity]
    }),
    h.fixture.message(h.wooToken, group, owner, 1410, handle, { entities: [entity] })
  ]
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(Math.max(...updates)))
  expect((await h.snapshot()).joinRequests).toEqual([])
  h.fixture.message(h.wooToken, group, guest, 1411, handle, { entities: [entity] })
  await waitFor(async () =>
    expect((await h.snapshot()).joinRequests).toMatchObject([
      {
        status: 'pending',
        requester: { userId: String(guest.id) },
        source: { botId: bot, chatId: String(group.id), messageId: '1411' }
      }
    ])
  )
  expect(h.threadId(group)).toBeUndefined()
  expect(h.threadId(forum, 'general')).toBeUndefined()
  expect(
    h.readDatabase((db) => db.prepare('SELECT count(*) AS count FROM telegram_requests').get())
  ).toMatchObject({ count: 0 })
  expect(h.runTurn).not.toHaveBeenCalled()
})

it('retains the group and thread when a bot rejoins and requires enabling it again', async () => {
  const h = await harness()
  const bot = await h.configureBot('woo')
  await h.pair(bot)
  const binding = await h.bind(bot, group)
  const original = '@FixtureWooBot first task'
  const fields = { entities: [{ type: 'mention', offset: 0, length: '@FixtureWooBot'.length }] }
  h.fixture.message(h.wooToken, group, owner, 1501, original, fields)
  const first = await h.waitForDelivery(() => h.threadId(group), 1501)

  const updateMembership = (status: 'left' | 'member') => {
    h.fixture.member(wooTelegramId, group.id, status)
    h.fixture.push(h.wooToken, {
      my_chat_member: {
        chat: group,
        new_chat_member: { status, user: { id: wooTelegramId, is_bot: true, first_name: 'Woo' } }
      }
    })
  }
  updateMembership('left')
  await waitFor(async () =>
    expect((await h.snapshot()).bindings[0]?.bots[0]).toMatchObject({
      botId: bot,
      enabled: false,
      membership: 'not_member'
    })
  )
  updateMembership('member')
  await waitFor(async () =>
    expect((await h.snapshot()).bindings[0]).toMatchObject({
      id: binding.id,
      projectId: binding.projectId,
      revision: binding.revision,
      bots: [{ botId: bot, enabled: false, membership: 'member' }]
    })
  )

  h.fixture.message(h.wooToken, group, owner, 1502, '@FixtureWooBot while disabled', fields)
  const disabled = h.fixture.message(h.wooToken, group, guest, 1503, '@FixtureWooBot', fields)
  await waitFor(() => expect(h.fixture.offset(h.wooToken)).toBeGreaterThan(disabled))
  expect((await h.snapshot()).joinRequests).toEqual([])
  expect(h.runTurn).toHaveBeenCalledTimes(1)
  await h.snapshot(`/bindings/${binding.id}/bots/${bot}`, 'PUT', {
    expectedRevision: binding.revision,
    enabled: true
  })
  h.fixture.message(h.wooToken, group, owner, 1504, '@FixtureWooBot after enabling', fields)
  expect((await h.waitForDelivery(() => h.threadId(group), 1504)).threadId).toBe(first.threadId)
  expect(h.runTurn).toHaveBeenCalledTimes(2)
})
