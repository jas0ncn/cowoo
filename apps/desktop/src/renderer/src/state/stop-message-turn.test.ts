import type { DaemonRuntimeInfo, Message } from '@cowoo/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { stopMessageTurn } from './stop-message-turn'
import { ensureThreadHistory, setHistoryConnection } from './thread-history-cache'
import { useThreadMessagesStore } from './thread-messages-store'

const daemon: DaemonRuntimeInfo = {
  host: '127.0.0.1',
  port: 43123,
  token: 'test-token-1234567890',
  appVersion: '0.16.1',
  pid: 1,
  startedAt: 1_000
}
const live: Message = {
  id: 'turn',
  threadId: 'chat',
  senderType: 'agent',
  senderAgentId: 'agent',
  targetAgentId: null,
  content: '',
  steps: [],
  status: 'streaming',
  usage: null,
  createdAt: 1_000,
  completedAt: null,
  turnAnchor: true
}
const finished: Message = { ...live, status: 'done', completedAt: 2_000 }
const reply: Message = {
  ...finished,
  id: 'reply',
  turnAnchor: false,
  turnId: live.id,
  content: 'Final reply'
}
const store = useThreadMessagesStore.getState
const load = () => ensureThreadHistory(daemon, live.threadId)
const stop = () => stopMessageTurn(daemon, live.threadId, live.id)

afterEach(() => {
  setHistoryConnection(daemon, false)
  useThreadMessagesStore.setState(useThreadMessagesStore.getInitialState())
  vi.unstubAllGlobals()
})

it.each([true, false])(
  'bypasses a cached streaming history when Stop returns aborted=%s without any socket updates',
  async (aborted) => {
    const anchor = aborted ? { ...finished, status: 'aborted' } : finished
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ messages: [live] }))
      .mockResolvedValueOnce(Response.json({ aborted }))
      .mockResolvedValueOnce(Response.json({ messages: [anchor, reply] }))
    vi.stubGlobal('fetch', fetch)
    setHistoryConnection(daemon, true)
    await load()
    expect(await stop()).toBe(true)
    await load()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(store().messagesByThread.chat).toEqual([anchor, reply])
  }
)

it('reports a rejected abort when the other daemon still owns a live turn', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ messages: [live] }))
    .mockResolvedValueOnce(Response.json({ aborted: false }))
    .mockResolvedValueOnce(Response.json({ messages: [live] }))
  vi.stubGlobal('fetch', fetch)
  await load()
  expect(await stop()).toBe(false)
  expect(store().messagesByThread.chat).toEqual([live])
})

it('keeps a newer terminal socket event when the Stop refresh is stale', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ messages: [live] }))
    .mockResolvedValueOnce(Response.json({ aborted: false }))
    .mockImplementationOnce(async () => {
      store().applyDaemonEventsBatch([
        { kind: 'message_updated', message: finished },
        { kind: 'message_updated', message: reply }
      ])
      return Response.json({ messages: [live] })
    })
  vi.stubGlobal('fetch', fetch)
  await load()
  expect(await stop()).toBe(true)
  expect(store().messagesByThread.chat).toEqual([finished, reply])
})

it('does not restore a thread evicted while the Stop request was pending', async () => {
  const pending = Promise.withResolvers<Response>()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ messages: [live] }))
    .mockReturnValueOnce(pending.promise)
  vi.stubGlobal('fetch', fetch)
  await load()
  const request = stop()
  for (const id of ['a', 'b', 'c', 'd', 'e']) store().retainHistory(id)
  pending.resolve(Response.json({ aborted: false }))
  await request
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(store().recentThreadIds).toEqual(['a', 'b', 'c', 'd', 'e'])
})

it('does not let buffered creation frames reopen a repaired turn or its publication', () => {
  useThreadMessagesStore.setState({
    recentThreadIds: [live.threadId],
    messagesByThread: { chat: [finished, reply] }
  })
  store().applyDaemonEventsBatch([
    { kind: 'message_created', message: live },
    { kind: 'message_created', message: { ...reply, turnPending: true } }
  ])
  expect(store().messagesByThread.chat).toEqual([finished, reply])
})
