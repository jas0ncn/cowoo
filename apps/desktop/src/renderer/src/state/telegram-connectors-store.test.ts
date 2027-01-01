import type {
  DaemonRuntimeInfo,
  TelegramBindingRequest,
  TelegramBotSummary,
  TelegramConnectorOverview,
  TelegramDelivery,
  TelegramGroupBinding,
  TelegramPairing,
  TelegramPerson,
  TelegramPosition
} from '@cowoo/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { telegramApi } from '@/lib/telegram-connector-api'
import {
  applyTelegramDaemonEvent,
  applyTelegramMutation,
  refreshTelegramDeliveries,
  refreshTelegramOverview,
  setTelegramDaemon,
  setTelegramDaemonLive,
  useTelegramConnectorsStore
} from './telegram-connectors-store'

const daemon: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 41234,
  token: 'local-telegram-test',
  startedAt: 1,
  appVersion: '0.17.2'
}

const person: TelegramPerson = { userId: '24', username: 'verified', displayName: 'Verified Owner' }
const wooBot: TelegramBotSummary = {
  id: 'woo-bot',
  telegramBotId: '1234',
  role: 'woo',
  agentId: null,
  defaultProjectId: null,
  username: 'ExampleWooBot',
  displayName: 'Example Woo',
  canJoinGroups: true,
  enabled: true,
  privateChatEnabled: false,
  status: 'connected',
  issue: null
}
const binding: TelegramGroupBinding = {
  id: 'bound-group',
  chatId: '-100314',
  title: 'Release topics',
  chatType: 'supergroup',
  isForum: true,
  projectId: 'release-project',
  revision: 8,
  fallbackAgentId: null,
  effectiveAgentId: 'project-lead',
  needsFallbackAgent: false,
  bots: [{ botId: wooBot.id, enabled: true, membership: 'member' }],
  issue: null
}
const source: TelegramPosition = {
  botId: wooBot.id,
  botUsername: wooBot.username,
  chatId: binding.chatId,
  chatTitle: binding.title,
  chatType: binding.chatType,
  messageId: '7',
  messageThreadId: '5',
  topic: 'topic',
  topicTitle: 'Prepare release',
  bindingId: binding.id,
  bindingRevision: binding.revision,
  url: 'https://t.me/c/314/5/7'
}

const snapshot = (
  revision: number,
  patch: Partial<TelegramConnectorOverview> = {}
): TelegramConnectorOverview => ({
  provider: 'telegram',
  revision,
  bots: [wooBot],
  owner: null,
  pairing: null,
  bindings: [],
  threadLinks: [],
  bindingRequests: [],
  joinRequests: [],
  grants: [],
  fullAccessRequests: [],
  ...patch
})

const fetchMock = vi.fn<typeof fetch>()
const json = (data: unknown, status = 200) => Response.json(data, { status })
const state = useTelegramConnectorsStore.getState
const push = (overview: TelegramConnectorOverview) =>
  applyTelegramDaemonEvent({ kind: 'telegram_connector_updated', overview })

beforeEach(() => {
  setTelegramDaemon(null)
  setTelegramDaemon(daemon)
  setTelegramDaemonLive(daemon, true)
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => vi.unstubAllGlobals())

it('applies a pairing confirmation event before a late link response and keeps private chat opt-in', async () => {
  const waiting: TelegramPairing = {
    id: 'pair',
    botId: wooBot.id,
    status: 'waiting_for_start',
    candidate: null,
    expiresAt: 1900000000000
  }
  const response = Promise.withResolvers<Response>()
  fetchMock.mockReturnValueOnce(response.promise)
  const start = telegramApi.startPairing(daemon, wooBot.id)
  push(snapshot(2, { pairing: { ...waiting, status: 'awaiting_confirmation', candidate: person } }))
  response.resolve(
    json(
      {
        overview: snapshot(1, { pairing: waiting }),
        pairingId: 'pair',
        startUrl: 'https://t.me/ExampleWooBot?start=temporary'
      },
      201
    )
  )
  applyTelegramMutation(daemon, await start)
  expect(state().pairingLink).toBeNull()
  expect(state().overview?.pairing?.candidate).toEqual(person)
  expect(state().overview?.owner).toBeNull()

  fetchMock.mockResolvedValueOnce(
    json({
      overview: snapshot(3, {
        owner: person,
        pairing: { ...waiting, status: 'confirmed', candidate: person }
      })
    })
  )
  applyTelegramMutation(daemon, await telegramApi.confirmPairing(daemon, waiting.id))
  expect(state().overview?.owner).toEqual(person)
  expect(state().overview?.bots[0]?.privateChatEnabled).toBe(false)
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
    'http://127.0.0.1:41234/api/connectors/telegram/pairings',
    'http://127.0.0.1:41234/api/connectors/telegram/pairings/pair/confirm'
  ])
})

it('updates a first binding from Telegram without a confirmation mutation', async () => {
  const request: TelegramBindingRequest = {
    id: 'choose-group',
    projectId: binding.projectId,
    botId: wooBot.id,
    status: 'waiting_for_group',
    bindingId: null,
    expiresAt: 1900000000000,
    issue: null
  }
  fetchMock.mockResolvedValueOnce(
    json(
      {
        overview: snapshot(1, { owner: person, bindingRequests: [request] }),
        requestId: request.id,
        startGroupUrl: 'https://t.me/ExampleWooBot?startgroup=temporary',
        bindCommand: '/bind@ExampleWooBot temporary'
      },
      201
    )
  )
  applyTelegramMutation(
    daemon,
    await telegramApi.startBinding(daemon, { projectId: binding.projectId, botId: wooBot.id })
  )
  expect(state().bindingLinks[request.id]?.bindCommand).toContain('temporary')

  push(
    snapshot(2, {
      owner: person,
      bindings: [binding],
      bindingRequests: [{ ...request, status: 'bound', bindingId: binding.id }]
    })
  )
  expect(state().overview?.bindings).toEqual([binding])
  expect(state().bindingLinks[request.id]).toBeUndefined()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('retains newer bot and delivery states when REST arrives after WebSocket', async () => {
  const response = Promise.withResolvers<Response>()
  fetchMock.mockReturnValueOnce(response.promise)
  const loadOverview = refreshTelegramOverview(daemon)
  push(snapshot(9, { bots: [{ ...wooBot, enabled: false, status: 'disabled' }] }))
  response.resolve(json({ overview: snapshot(8) }))
  await loadOverview
  expect(state().overview?.bots[0]?.status).toBe('disabled')

  const delivery: TelegramDelivery = {
    id: 'outbox-1',
    threadId: 'task-thread',
    requestMessageId: 'request',
    responseMessageId: 'response',
    source,
    sendingBotId: wooBot.id,
    status: 'uncertain',
    sentParts: 1,
    totalParts: 2,
    externalMessageIds: ['8'],
    updatedAt: 91,
    issue: { code: 'delivery_uncertain', message: 'Check Telegram' }
  }
  applyTelegramDaemonEvent({ kind: 'telegram_delivery_updated', delivery })
  fetchMock.mockResolvedValueOnce(
    json({ deliveries: [{ ...delivery, status: 'sending', updatedAt: 90 }] })
  )
  await refreshTelegramDeliveries(daemon, 'task-thread')
  expect(state().deliveriesByResponse.response).toEqual(delivery)
  expect(fetchMock.mock.calls.every(([, request]) => request?.method === 'GET')).toBe(true)
})

it('exposes safe error codes without leaking the token from a response or retaining old daemon state', async () => {
  const token = '1234:inputOnly'
  fetchMock.mockResolvedValueOnce(
    json({ error: { code: 'invalid_token', message: `Rejected ${token}` } }, 400)
  )
  await expect(telegramApi.createBot(daemon, { role: 'woo', token })).rejects.toMatchObject({
    code: 'invalid_token',
    message: 'invalid_token'
  })
  expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ role: 'woo', token })

  const response = Promise.withResolvers<Response>()
  fetchMock.mockReturnValueOnce(response.promise)
  const previous = refreshTelegramOverview(daemon)
  setTelegramDaemon({ ...daemon, pid: 2 })
  response.resolve(json({ overview: snapshot(5, { owner: person }) }))
  await previous
  expect(state().overview).toBeNull()
  expect(state().live).toBe(false)
})
