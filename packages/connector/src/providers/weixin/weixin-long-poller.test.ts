import { afterEach, describe, expect, it } from 'vitest'
import { startMockIlinkServer, type MockIlinkServer } from './__fixtures__/mock-ilink-server.js'
import { WeixinHttpClient } from './weixin-http-client.js'
import { WeixinLongPoller } from './weixin-long-poller.js'
import type { WeixinMessage } from './weixin-types.js'

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('Timed out waiting for condition')
}

describe('WeixinLongPoller', () => {
  let mock: MockIlinkServer | null = null

  afterEach(async () => {
    if (mock) {
      await mock.close()
      mock = null
    }
  })

  it('calls notifystart, persists non-empty cursors, delivers uint64 messages, and calls notifystop on stop', async () => {
    mock = await startMockIlinkServer({ pollHoldMs: 120 })
    const client = new WeixinHttpClient({ baseUrl: mock.baseUrl })
    const received: WeixinMessage[] = []
    const cursors: string[] = []
    const statuses: string[] = []

    const poller = new WeixinLongPoller({
      client,
      baseUrl: mock.baseUrl,
      botToken: 'tok-1',
      initialCursor: '',
      pollTimeoutMs: 1_500,
      retryDelayMs: 30,
      onMessage: (m) => {
        received.push(m)
      },
      onCursor: (c) => {
        cursors.push(c)
      },
      onStatusChange: (s) => {
        statuses.push(s)
      },
      onStaleToken: () => {}
    })

    poller.start()
    await waitFor(() => statuses.includes('connected'))

    mock.pushInboundMessage(
      '{"message_id":90071992547409999,"from_user_id":"owner@im.wechat","context_token":"ctx-99","item_list":[{"type":1,"text_item":{"text":"hi"}}]}'
    )
    await waitFor(() => received.length === 1)

    expect(received[0]?.message_id).toBe('90071992547409999')
    expect(cursors).toEqual(['cursor_1'])
    expect(mock.notifyEvents.some((e) => e.kind === 'start')).toBe(true)

    await poller.stop()
    expect(mock.notifyEvents.some((e) => e.kind === 'stop')).toBe(true)
  })

  it('immediately halts with zero retries when getupdates returns -14', async () => {
    mock = await startMockIlinkServer({ pollHoldMs: 120 })
    const client = new WeixinHttpClient({ baseUrl: mock.baseUrl })
    let staleCount = 0

    mock.setForcedError({ endpoint: 'getupdates', errcode: -14, errmsg: 'session expired' })

    const poller = new WeixinLongPoller({
      client,
      baseUrl: mock.baseUrl,
      botToken: 'tok-expired',
      initialCursor: '',
      pollTimeoutMs: 1_500,
      retryDelayMs: 20,
      onMessage: () => {},
      onCursor: () => {},
      onStatusChange: () => {},
      onStaleToken: () => {
        staleCount += 1
      }
    })

    poller.start()
    await waitFor(() => staleCount === 1)
    // Wait briefly to prove zero retries happen after -14
    await new Promise((r) => setTimeout(r, 150))

    const getUpdatesCount = mock.requests.filter((r) => r.url.includes('/getupdates')).length
    expect(staleCount).toBe(1)
    expect(getUpdatesCount).toBe(1)
    expect(poller.isRunning()).toBe(false)
  })

  it('does not deadlock if onStaleToken calls stop() and skips notifystop on -14', async () => {
    mock = await startMockIlinkServer({ pollHoldMs: 50 })
    const client = new WeixinHttpClient({ baseUrl: mock.baseUrl })
    let resolved = false

    mock.setForcedError({ endpoint: 'getupdates', errcode: -14, errmsg: 'session expired' })

    const poller = new WeixinLongPoller({
      client,
      baseUrl: mock.baseUrl,
      botToken: 'tok-expired',
      initialCursor: '',
      pollTimeoutMs: 1_500,
      retryDelayMs: 20,
      onMessage: () => {},
      onCursor: () => {},
      onStatusChange: () => {},
      onStaleToken: async () => {
        await poller.stop()
        resolved = true
      }
    })

    poller.start()
    await waitFor(() => resolved, 1_500)
    expect(mock.notifyEvents.some((e) => e.kind === 'stop')).toBe(false)
    expect(poller.isRunning()).toBe(false)
  })

  it('does not deadlock if onMessage calls stop({ skipNotifyStop: true })', async () => {
    mock = await startMockIlinkServer({ pollHoldMs: 50 })
    const client = new WeixinHttpClient({ baseUrl: mock.baseUrl })
    let resolved = false

    const poller = new WeixinLongPoller({
      client,
      baseUrl: mock.baseUrl,
      botToken: 'tok-reentrant',
      initialCursor: '',
      pollTimeoutMs: 1_500,
      retryDelayMs: 20,
      onMessage: async () => {
        await poller.stop({ skipNotifyStop: true })
        resolved = true
      },
      onCursor: () => {},
      onStatusChange: () => {},
      onStaleToken: () => {}
    })

    poller.start()
    mock.pushInboundMessage(
      '{"message_id":1,"from_user_id":"owner@im.wechat","context_token":"ctx","item_list":[{"type":1,"text_item":{"text":"hi"}}]}'
    )
    await waitFor(() => resolved, 1_500)
    expect(mock.notifyEvents.some((e) => e.kind === 'stop')).toBe(false)
    expect(poller.isRunning()).toBe(false)
  })
})
