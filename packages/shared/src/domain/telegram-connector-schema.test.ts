import { expect, it } from 'vitest'
import { DaemonWsEventSchema } from '../protocol/daemon-events.js'
import { TelegramOverviewResponseSchema } from './telegram-connector-schema.js'

const overview = {
  provider: 'telegram',
  revision: 1,
  bots: [],
  owner: null,
  pairing: null,
  bindings: [],
  bindingRequests: [],
  joinRequests: [],
  grants: [],
  fullAccessRequests: []
} as const

it('preserves Telegram thread links across REST and WebSocket snapshots', () => {
  const threadLinks = [
    { threadId: 'thread-1', bindingId: 'group-1', url: 'https://t.me/c/1234567890/42' },
    { threadId: 'thread-2', bindingId: 'group-2', url: null }
  ]
  const snapshot = { ...overview, threadLinks }
  expect(TelegramOverviewResponseSchema.parse({ overview: snapshot }).overview.threadLinks).toEqual(
    threadLinks
  )
  const event = { kind: 'telegram_connector_updated', overview: snapshot }
  expect(DaemonWsEventSchema.parse(event)).toEqual(event)
})

it('accepts older Telegram overviews and rejects links outside the Telegram HTTPS origin', () => {
  expect(TelegramOverviewResponseSchema.parse({ overview }).overview.threadLinks).toEqual([])
  for (const url of ['http://t.me/c/123/42', 'https://t.me.example.com/c/123/42']) {
    expect(
      TelegramOverviewResponseSchema.safeParse({
        overview: {
          ...overview,
          threadLinks: [{ threadId: 'thread-1', bindingId: 'group-1', url }]
        }
      }).success
    ).toBe(false)
  }
})

it('preserves distinct bindings for topics in the same forum', () => {
  const group = {
    chatId: '-1001234567890',
    chatType: 'supergroup',
    isForum: true,
    revision: 1,
    fallbackAgentId: null,
    effectiveAgentId: null,
    needsFallbackAgent: true,
    bots: [],
    issue: null
  }
  const bindings = [
    { ...group, id: 'general', projectId: 'project-a', title: 'Forum / General' },
    { ...group, id: 'support', projectId: 'project-b', title: 'Forum / Support' }
  ]
  const snapshot = { ...overview, bindings }
  expect(TelegramOverviewResponseSchema.parse({ overview: snapshot }).overview.bindings).toEqual(
    bindings
  )
  expect(
    DaemonWsEventSchema.parse({ kind: 'telegram_connector_updated', overview: snapshot })
  ).toMatchObject({ overview: { bindings } })
})
