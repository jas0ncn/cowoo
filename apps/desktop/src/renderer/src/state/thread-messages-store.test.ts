import { continuesAgentMessages, groupTimelineMessages, messageOrder } from './thread-message-order'
import {
  createTurnActivity,
  type DaemonRuntimeInfo,
  type Message,
  type QueuedTurnItem
} from '@cowoo/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureThreadHistory, setHistoryConnection } from './thread-history-cache'
import { useThreadMessagesStore } from './thread-messages-store'
import { useTraceFoldStore } from './trace-fold-state'

const DAEMON: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 43123,
  token: 'test-token-1234567890',
  startedAt: 1_000,
  appVersion: '0.14.1'
}

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg-1',
    threadId: 'thread-a',
    senderType: 'agent',
    senderAgentId: 'agent-1',
    targetAgentId: null,
    content: '',
    steps: [],
    status: 'streaming',
    usage: null,
    createdAt: 1_000,
    completedAt: null,
    ...overrides
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}

beforeEach(() => {
  useThreadMessagesStore.setState({
    recentThreadIds: [],
    messagesByThread: {},
    streamingByThread: {},
    queueByThread: {},
    loadingByThread: {},
    sendingByThread: {},
    abortingByThread: {},
    errorByThread: {}
  })
  useTraceFoldStore.setState({
    expandedTraces: new Set(),
    expandedToolOutputs: new Set()
  })
})

afterEach(() => {
  setHistoryConnection(DAEMON, false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useThreadMessagesStore', () => {
  it('keeps a reply target from an earlier page in the grouped timeline', async () => {
    const source = makeMessage({
      id: 'source',
      senderType: 'user',
      status: 'done',
      content: 'first'
    })
    const reply = makeMessage({
      id: 'reply',
      status: 'done',
      content: 'last',
      replyToMessageId: source.id
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ messages: [source], nextCursor: '1000:1' }))
      .mockResolvedValueOnce(jsonResponse({ messages: [reply], nextCursor: null }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')).toBe(true)
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain('cursor=1000%3A1')
    const history = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    const rows = groupTimelineMessages(messageOrder(history))
    expect(rows.flat().map((entry) => entry.id)).toEqual(['source', 'reply'])
  })

  it('shares history requests and only reuses complete snapshots while connected', async () => {
    const first = deferred<Response>()
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockImplementation(async () => jsonResponse({ messages: [] }))
    vi.stubGlobal('fetch', fetchMock)
    setHistoryConnection(DAEMON, true)
    const load = () => ensureThreadHistory(DAEMON, 'thread-a')
    const pending = load()
    expect(load()).toBe(pending)
    first.resolve(jsonResponse({ messages: [] }))
    await pending
    await load()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    setHistoryConnection(DAEMON, false)
    await load()
    await load()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    setHistoryConnection(DAEMON, true)
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }))
    expect(await load()).toBe(false)
    expect(await load()).toBe(true)
    await load()
    expect(fetchMock).toHaveBeenCalledTimes(5)
    setHistoryConnection(DAEMON, false)
  })

  it('does not let a pre-disconnect request replace or cache over a reconnected snapshot', async () => {
    const first = deferred<Response>()
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(
        jsonResponse({ messages: [makeMessage({ content: 'After reconnect' })] })
      )
    vi.stubGlobal('fetch', fetchMock)
    setHistoryConnection(DAEMON, true)
    const beforeDisconnect = ensureThreadHistory(DAEMON, 'thread-a')
    setHistoryConnection(DAEMON, false)
    setHistoryConnection(DAEMON, true)
    expect(await ensureThreadHistory(DAEMON, 'thread-a')).toBe(true)
    first.resolve(jsonResponse({ messages: [] }))
    expect(await beforeDisconnect).toBe(false)
    await ensureThreadHistory(DAEMON, 'thread-a')
    expect(useThreadMessagesStore.getState().messagesByThread['thread-a']?.[0]?.content).toBe(
      'After reconnect'
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
    setHistoryConnection(DAEMON, false)
  })

  it('keeps the five most recently opened histories and reloads the evicted thread', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const threadId = new URL(url).pathname.split('/')[3]!
      return jsonResponse({ messages: [makeMessage({ threadId, id: threadId, status: 'done' })] })
    })
    vi.stubGlobal('fetch', fetchMock)
    setHistoryConnection(DAEMON, true)
    const open = (id: string) => ensureThreadHistory(DAEMON, id)

    for (const id of ['a', 'b', 'c', 'd', 'e', 'a', 'f']) await open(id)

    const store = useThreadMessagesStore.getState
    expect(store().recentThreadIds).toEqual(['c', 'd', 'e', 'a', 'f'])
    expect(Object.keys(store().messagesByThread).toSorted()).toEqual(['a', 'c', 'd', 'e', 'f'])
    expect(store().loadingByThread).not.toHaveProperty('b')
    expect(fetchMock).toHaveBeenCalledTimes(6)

    store().applyDaemonEventsBatch([
      { kind: 'message_created', message: makeMessage({ threadId: 'b', status: 'done' }) },
      { kind: 'message_created', message: makeMessage({ threadId: 'unopened', status: 'done' }) }
    ])

    expect(store().messagesByThread).not.toHaveProperty('b')
    expect(store().messagesByThread).not.toHaveProperty('unopened')

    await open('b')

    expect(store().messagesByThread.b?.[0]?.id).toBe('b')
    expect(store().messagesByThread).not.toHaveProperty('c')
    expect(fetchMock).toHaveBeenCalledTimes(7)
  })

  it('cancels an evicted request and keeps the replacement request when the old one finishes', async () => {
    const first = deferred<Response>()
    const second = deferred<Response>()
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      jsonResponse({ messages: [] })
    )
    fetchMock.mockReturnValueOnce(first.promise)
    vi.stubGlobal('fetch', fetchMock)
    setHistoryConnection(DAEMON, true)

    const evicted = ensureThreadHistory(DAEMON, 'thread-a')
    for (const id of ['b', 'c', 'd', 'e', 'f']) await ensureThreadHistory(DAEMON, id)

    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)

    fetchMock.mockReturnValueOnce(second.promise)
    const reopened = ensureThreadHistory(DAEMON, 'thread-a')
    first.resolve(jsonResponse({ messages: [makeMessage({ content: 'Old snapshot' })] }))

    expect(await evicted).toBe(false)
    expect(useThreadMessagesStore.getState().messagesByThread).not.toHaveProperty('thread-a')
    expect(ensureThreadHistory(DAEMON, 'thread-a')).toBe(reopened)

    second.resolve(jsonResponse({ messages: [makeMessage({ content: 'New snapshot' })] }))

    expect(await reopened).toBe(true)
    expect(useThreadMessagesStore.getState().messagesByThread['thread-a']?.[0]?.content).toBe(
      'New snapshot'
    )
  })

  it('keeps only live replies outside the history cache and restores their streamed content on reopen', async () => {
    const live = makeMessage({ id: 'live', createdAt: 2_000 })
    const earlier = makeMessage({ id: 'earlier', status: 'done' })
    const fetchMock = vi.fn(async (url: string) =>
      jsonResponse({ messages: url.includes('/thread-a/') ? [earlier, live] : [] })
    )
    vi.stubGlobal('fetch', fetchMock)
    setHistoryConnection(DAEMON, true)
    const store = useThreadMessagesStore.getState
    const appendDelta = (text: string) =>
      store().applyDaemonEventsBatch([
        {
          kind: 'agent_event',
          threadId: 'thread-a',
          agentId: 'agent-1',
          messageId: live.id,
          event: { type: 'message_delta', text }
        }
      ])

    await ensureThreadHistory(DAEMON, 'thread-a')
    appendDelta('Before eviction. ')
    for (const id of ['b', 'c', 'd', 'e', 'f']) await ensureThreadHistory(DAEMON, id)

    expect(store().messagesByThread).not.toHaveProperty('thread-a')
    expect(store().streamingByThread['thread-a']?.map((message) => message.id)).toEqual([live.id])

    appendDelta('While evicted.')
    await ensureThreadHistory(DAEMON, 'thread-a')

    expect(store().messagesByThread['thread-a']?.map((message) => message.content)).toEqual([
      earlier.content,
      'Before eviction. While evicted.'
    ])
    expect(store().streamingByThread).not.toHaveProperty('thread-a')

    for (const id of ['b', 'c', 'd', 'e', 'f']) await ensureThreadHistory(DAEMON, id)
    store().applyDaemonEventsBatch([
      { kind: 'message_updated', message: { ...live, status: 'done', content: 'Final' } }
    ])

    expect(store().messagesByThread).not.toHaveProperty('thread-a')
    expect(store().streamingByThread).not.toHaveProperty('thread-a')
  })

  it('does not restore an evicted history when sending returns late', async () => {
    const post = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) =>
        init?.method === 'POST' ? post.promise : Promise.resolve(jsonResponse({ messages: [] }))
      )
    )
    setHistoryConnection(DAEMON, true)

    await ensureThreadHistory(DAEMON, 'thread-a')
    const store = useThreadMessagesStore.getState
    const sending = store().sendMessage(DAEMON, 'thread-a', 'agent-1', 'Hello')
    for (const id of ['b', 'c', 'd', 'e', 'f']) await ensureThreadHistory(DAEMON, id)
    post.resolve(jsonResponse({ userMessage: makeMessage({ content: 'Hello', status: 'done' }) }))
    await sending

    expect(store().sendingByThread['thread-a']).toBe(false)
    expect(store().messagesByThread).not.toHaveProperty('thread-a')
  })

  it('returns the future message ID without inserting a queued message into the timeline', async () => {
    const queued = {
      id: 'queued',
      threadId: 'thread-a',
      targetAgentId: 'agent-1',
      content: 'Follow up',
      createdAt: 1_000
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ userMessage: null, agentMessage: null, queuedItems: [queued] })
      )
    )
    const store = useThreadMessagesStore.getState
    store().retainHistory(queued.threadId)

    await expect(
      store().sendMessage(DAEMON, queued.threadId, queued.targetAgentId, queued.content)
    ).resolves.toBe(queued.id)
    expect(store().messagesByThread[queued.threadId]).toEqual([])
  })

  it('preserves row order and old snapshots across interleaved deltas and invalidates order on insert', () => {
    const original = [makeMessage({ id: 'a' }), makeMessage({ id: 'b' })]
    const order = messageOrder(original)
    useThreadMessagesStore.getState().retainHistory('thread-a')
    useThreadMessagesStore.setState({ messagesByThread: { 'thread-a': original } })
    const apply = useThreadMessagesStore.getState().applyDaemonEventsBatch
    const delta = (messageId: string, text: string) => ({
      kind: 'agent_event' as const,
      threadId: original[0]!.threadId,
      agentId: 'agent',
      messageId,
      event: { type: 'message_delta' as const, text }
    })
    apply([delta('a', 'A'), delta('b', 'B'), delta('a', 'C')])
    const updated = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(updated.map((m) => m.content)).toEqual(['AC', 'B'])
    expect(original.map((m) => m.content)).toEqual(['', ''])
    expect(messageOrder(updated)).toBe(order)
    apply([{ kind: 'message_created', message: makeMessage({ id: 'c' }) }, delta('c', 'D')])
    const appended = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(messageOrder(appended).map((row) => row.id)).toEqual(['a', 'b', 'c'])
    expect(appended[2]?.content).toBe('D')
  })

  it('preserves live streaming content and steps when reloading a thread with an empty DB streaming row', async () => {
    const userMsg = makeMessage({
      id: 'user-1',
      senderType: 'user',
      senderAgentId: null,
      targetAgentId: 'agent-1',
      content: 'Question in A',
      status: 'done',
      completedAt: 1_000
    })
    const blankAgent = makeMessage({ id: 'agent-1', createdAt: 1_001 })

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ messages: [userMsg, blankAgent] }))
    )

    await useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')
    useThreadMessagesStore.getState().applyDaemonEventsBatch([
      {
        kind: 'agent_event',
        threadId: 'thread-a',
        messageId: 'agent-1',
        agentId: 'agent-1',
        event: {
          type: 'tool_start',
          toolCallId: 'tool-1',
          name: 'Read',
          input: { file_path: 'a.ts' }
        }
      },
      {
        kind: 'agent_event',
        threadId: 'thread-a',
        messageId: 'agent-1',
        agentId: 'agent-1',
        event: { type: 'tool_end', toolCallId: 'tool-1', status: 'ok' }
      },
      {
        kind: 'agent_event',
        threadId: 'thread-a',
        messageId: 'agent-1',
        agentId: 'agent-1',
        event: { type: 'message_delta', text: 'Live partial answer' }
      }
    ])

    // Simulate returning to Thread A or remounting ThreadWorkspace while daemon DB still holds blankAgent.
    await useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')

    const list = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(list).toHaveLength(2)
    expect(list[1]?.content).toBe('Live partial answer')
    expect(list[1]?.steps).toHaveLength(2)
    expect(list[1]?.steps[0]).toMatchObject({ kind: 'tool', toolCallId: 'tool-1', status: 'ok' })
  })

  it('does not overwrite a newer message_updated completion with an in-flight stale GET snapshot', async () => {
    const userMsg = makeMessage({
      id: 'user-1',
      senderType: 'user',
      senderAgentId: null,
      targetAgentId: 'agent-1',
      content: 'Hi',
      status: 'done',
      completedAt: 1_000
    })
    const blankAgent = makeMessage({ id: 'agent-1', createdAt: 1_001 })
    const completedAgent = makeMessage({
      id: 'agent-1',
      createdAt: 1_001,
      content: 'Final reply',
      steps: [{ kind: 'text', text: 'Final reply' }],
      status: 'done',
      completedAt: 2_000
    })

    const pendingFetch = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => pendingFetch.promise)
    )

    const loadPromise = useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')
    useThreadMessagesStore
      .getState()
      .applyDaemonEventsBatch([{ kind: 'message_updated', message: completedAgent }])

    pendingFetch.resolve(jsonResponse({ messages: [userMsg, blankAgent] }))
    await loadPromise

    const list = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(list.map((m) => m.id)).toEqual(['user-1', 'agent-1'])
    expect(list[1]?.status).toBe('done')
    expect(list[1]?.content).toBe('Final reply')
  })

  it('discards out-of-order older loadMessages responses for the same thread', async () => {
    const first = deferred<Response>()
    const second = deferred<Response>()
    const fetchMock = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    vi.stubGlobal('fetch', fetchMock)

    const p1 = useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')
    const p2 = useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')

    second.resolve(
      jsonResponse({
        messages: [makeMessage({ id: 'newer', content: 'v2', status: 'done', completedAt: 2_000 })]
      })
    )
    await p2

    first.resolve(
      jsonResponse({
        messages: [makeMessage({ id: 'older', content: 'v1', status: 'done', completedAt: 1_500 })]
      })
    )
    await p1

    const list = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(list.map((m) => m.id)).toEqual(['newer'])
  })

  it('merges background WS messages with historical messages and replays unmatched in-flight agent_events', async () => {
    const history = makeMessage({
      id: 'hist-1',
      content: 'Earlier reply',
      status: 'done',
      completedAt: 500
    })
    const active = makeMessage({ id: 'agent-2', createdAt: 1_500 })

    // Simulate background creation + streaming before Thread A was ever opened.
    useThreadMessagesStore.getState().applyDaemonEventsBatch([
      { kind: 'message_created', message: active },
      {
        kind: 'agent_event',
        threadId: 'thread-a',
        messageId: 'agent-2',
        agentId: 'agent-1',
        event: { type: 'message_delta', text: 'Background stream' }
      }
    ])

    const pendingLoad = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => pendingLoad.promise)
    )
    const loadPromise = useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')

    // An agent_event for a third message not yet in local state arrives while loadMessages is in flight.
    const third = makeMessage({ id: 'agent-3', createdAt: 1_800 })
    useThreadMessagesStore.getState().applyDaemonEventsBatch([
      {
        kind: 'agent_event',
        threadId: 'thread-a',
        messageId: 'agent-3',
        agentId: 'agent-1',
        event: { type: 'message_delta', text: 'Buffered delta' }
      }
    ])

    pendingLoad.resolve(jsonResponse({ messages: [history, active, third] }))
    await loadPromise

    const list = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(list.map((m) => m.id)).toEqual(['hist-1', 'agent-2', 'agent-3'])
    expect(list[1]?.content).toBe('Background stream')
    expect(list[2]?.content).toBe('Buffered delta')
  })

  it('clears persisted trace fold on retry message_updated and prevents stale fetch from reverting retry', async () => {
    const failed = makeMessage({
      id: 'agent-1',
      status: 'error',
      resumeFailure: 'failed',
      content: 'Resume error',
      steps: [
        {
          kind: 'tool',
          toolCallId: 't1',
          name: 'Read',
          status: 'ok',
          startedAt: 1_000,
          finishedAt: 1_100
        }
      ],
      completedAt: 1_200
    })
    const retried = makeMessage({ id: 'agent-1', status: 'streaming', content: '', steps: [] })

    useThreadMessagesStore.setState({ messagesByThread: { 'thread-a': [failed] } })
    useTraceFoldStore.getState().toggleTrace('agent-1')
    expect(useTraceFoldStore.getState().expandedTraces.has('agent-1')).toBe(true)

    const pendingLoad = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => pendingLoad.promise)
    )
    const loadPromise = useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')

    useThreadMessagesStore
      .getState()
      .applyDaemonEventsBatch([{ kind: 'message_updated', message: retried }])
    expect(useTraceFoldStore.getState().expandedTraces.has('agent-1')).toBe(false)

    pendingLoad.resolve(jsonResponse({ messages: [failed] }))
    await loadPromise

    expect(useThreadMessagesStore.getState().messagesByThread['thread-a']?.[0]?.status).toBe(
      'streaming'
    )
  })

  it('preserves early WS streaming deltas when sendMessage POST resolves afterwards', async () => {
    useThreadMessagesStore.getState().retainHistory('thread-a')
    const userMsg = makeMessage({
      id: 'u-1',
      senderType: 'user',
      senderAgentId: null,
      targetAgentId: 'agent-1',
      content: 'Hello',
      status: 'done',
      completedAt: 1_000
    })
    const blankAgent = makeMessage({ id: 'a-1', createdAt: 1_001 })

    const postDeferred = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => postDeferred.promise)
    )

    const sendPromise = useThreadMessagesStore
      .getState()
      .sendMessage(DAEMON, 'thread-a', 'agent-1', 'Hello')

    useThreadMessagesStore.getState().applyDaemonEventsBatch([
      { kind: 'message_created', message: userMsg },
      { kind: 'message_created', message: blankAgent },
      {
        kind: 'agent_event',
        threadId: 'thread-a',
        messageId: 'a-1',
        agentId: 'agent-1',
        event: { type: 'message_delta', text: 'Already streamed' }
      }
    ])

    postDeferred.resolve(
      jsonResponse({ userMessage: userMsg, agentMessage: blankAgent, agentMessages: [blankAgent] })
    )
    await sendPromise

    const list = useThreadMessagesStore.getState().messagesByThread['thread-a']!
    expect(list[1]?.content).toBe('Already streamed')
  })

  it('preserves partial content when daemon reconciles an orphaned streaming turn as empty aborted', async () => {
    const live = makeMessage({
      id: 'agent-1',
      content: 'Partial answer',
      steps: [{ kind: 'text', text: 'Partial answer' }],
      status: 'streaming'
    })
    const orphanedAborted = makeMessage({
      id: 'agent-1',
      content: '',
      steps: [],
      status: 'aborted',
      completedAt: 2_000
    })

    useThreadMessagesStore.setState({ messagesByThread: { 'thread-a': [live] } })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ messages: [orphanedAborted] }))
    )

    await useThreadMessagesStore.getState().loadMessages(DAEMON, 'thread-a')
    const msg = useThreadMessagesStore.getState().messagesByThread['thread-a']?.[0]
    expect(msg?.status).toBe('aborted')
    expect(msg?.content).toBe('Partial answer')
    expect(msg?.steps).toHaveLength(1)
  })

  it('ignores stale loadQueue responses after thread_queue_updated arrives', async () => {
    const staleItem: QueuedTurnItem = {
      id: 'q-1',
      threadId: 'thread-a',
      targetAgentId: 'agent-1',
      content: 'Queued 1',
      createdAt: 1_000
    }
    const queueFetch = deferred<Response>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => queueFetch.promise)
    )

    const p = useThreadMessagesStore.getState().loadQueue(DAEMON, 'thread-a')
    useThreadMessagesStore
      .getState()
      .applyDaemonEventsBatch([{ kind: 'thread_queue_updated', threadId: 'thread-a', queue: [] }])

    queueFetch.resolve(jsonResponse({ queue: [staleItem] }))
    await p

    expect(useThreadMessagesStore.getState().queueByThread['thread-a']).toEqual([])
  })
})

it('keeps publications separate and moves only live activity below incoming messages', () => {
  const messages = [
    makeMessage({ id: 'a', turnAnchor: true }),
    makeMessage({ id: 'a1', turnId: 'a' }),
    makeMessage({ id: 'b', turnAnchor: true }),
    makeMessage({ id: 'a2', turnId: 'a' }),
    makeMessage({ id: 'b1', turnId: 'b' }),
    makeMessage({ id: 'user', senderType: 'user' }),
    makeMessage({ id: 'a3', turnId: 'a' })
  ]
  expect(
    groupTimelineMessages(messageOrder(messages)).map((group) => group.map(({ id }) => id))
  ).toEqual([['a1'], ['a2'], ['b1'], ['user'], ['a3'], ['a'], ['b']])
  expect(
    groupTimelineMessages(messageOrder(messages), undefined, false).map((row) => row[0]?.id)
  ).toEqual(['a1', 'a2', 'b1', 'user', 'a3'])
})

it('keeps a late failure below the user message that arrived during work', () => {
  const messages = [
    makeMessage({ id: 'failed', turnAnchor: true, status: 'error', completedAt: 3000 }),
    makeMessage({ id: 'user', senderType: 'user', createdAt: 2000, status: 'done' })
  ]
  expect(groupTimelineMessages(messageOrder(messages)).map((row) => row[0]?.id)).toEqual([
    'user',
    'failed'
  ])
})

it('places each completed turn on its last visible publication when agents interleave', () => {
  const first = makeMessage({ id: 'a1', senderAgentId: 'agent-a', turnId: 'a', status: 'done' })
  const second = { ...first, id: 'a2', content: 'Another update', createdAt: first.createdAt + 2 }
  const messages = [
    makeMessage({ id: 'a', senderAgentId: 'agent-a', turnAnchor: true, status: 'done' }),
    makeMessage({ id: 'b', senderAgentId: 'agent-b', turnAnchor: true, status: 'done' }),
    makeMessage({ id: 'c', senderAgentId: 'agent-c', turnAnchor: true }),
    first,
    { ...first, id: 'b1', senderAgentId: 'agent-b', turnId: 'b', createdAt: first.createdAt + 1 },
    second,
    { ...second, id: 'a2-duplicate', createdAt: second.createdAt + 1 }
  ]
  const rows = groupTimelineMessages(messageOrder(messages))
  expect(rows.map((row) => row.map(({ id }) => id))).toEqual([
    ['a1'],
    ['b', 'b1'],
    ['a', 'a2'],
    ['c']
  ])
})

it('hides duration-only completed turns on reload while retaining visible activity and controls', () => {
  const emptyTurn = makeMessage({ id: 'empty', turnAnchor: true, status: 'done' })
  const activity = createTurnActivity()
  const messages = [
    { ...emptyTurn, activity },
    { ...emptyTurn, id: 'legacy' },
    { ...emptyTurn, id: 'active', status: 'streaming' as const },
    { ...emptyTurn, id: 'stopped', status: 'aborted' as const },
    { ...emptyTurn, id: 'failed', status: 'error' as const },
    { ...emptyTurn, id: 'command', activity: { ...activity, commands: 1 } },
    { ...emptyTurn, id: 'pending' },
    { ...emptyTurn, id: 'published' },
    makeMessage({ id: 'reply', turnId: 'published', content: 'Result' })
  ]

  const groups = groupTimelineMessages(messageOrder(messages), new Set(['pending']))
  expect(groups.map((group) => group.map(({ id }) => id))).toEqual([
    ['stopped'],
    ['failed'],
    ['command'],
    ['pending'],
    ['published', 'reply'],
    ['active']
  ])
})

it('removes a duration-only row when a live turn completes without changing its timestamp', () => {
  const live = makeMessage({ turnAnchor: true })
  useThreadMessagesStore.setState({
    recentThreadIds: [live.threadId],
    messagesByThread: { [live.threadId]: [live] }
  })
  const groups = () =>
    groupTimelineMessages(
      messageOrder(useThreadMessagesStore.getState().messagesByThread[live.threadId]!)
    )
  expect(groups()).toHaveLength(1)

  useThreadMessagesStore
    .getState()
    .applyDaemonEventsBatch([
      { kind: 'message_updated', message: { ...live, status: 'done', completedAt: 8_000 } }
    ])

  expect(groups()).toEqual([])
  expect(useThreadMessagesStore.getState().messagesByThread[live.threadId]).toHaveLength(1)
})

it('folds only adjacent identical historical replies without losing link targets', () => {
  const first = makeMessage({
    id: 'one',
    turnId: 'turn',
    status: 'done',
    content: 'Hello',
    replyToMessageId: 'request'
  })
  const duplicate = { ...first, id: 'two', createdAt: first.createdAt + 31000 }
  const ids = (messages: Message[], pending?: Set<string>) =>
    groupTimelineMessages(messageOrder([first, ...messages]), pending).map((row) => row.at(-1)?.id)
  expect(ids([duplicate])).toEqual(['one'])
  for (const change of [
    { turnId: 'next' },
    { replyToMessageId: 'other' },
    { content: 'More' },
    { senderAgentId: 'other' }
  ]) {
    expect(ids([{ ...duplicate, ...change }])).toEqual(['one', 'two'])
  }
  expect(ids([duplicate], new Set(['two']))).toEqual(['one', 'two'])
  expect(ids([duplicate, { ...duplicate, id: 'reply', replyToMessageId: 'two' }])).toEqual([
    'one',
    'two',
    'reply'
  ])
})

it('shares sender identity across distinct replies until a speaker or activity interrupts', () => {
  const a = makeMessage({ id: 'a', senderAgentId: 'a', status: 'done', content: 'First' })
  const rows = groupTimelineMessages(
    messageOrder([
      a,
      { ...a, id: 'second', content: 'Second' },
      { ...a, id: 'b', senderAgentId: 'b' },
      { ...a, id: 'human', senderType: 'user', senderAgentId: null },
      { ...a, id: 'again', turnId: 'first-turn' },
      { ...a, id: 'next-turn', turnId: 'second-turn' },
      { ...a, id: 'live', turnAnchor: true, status: 'streaming' }
    ])
  )
  expect(rows.map((row, i) => continuesAgentMessages(rows[i - 1], row))).toEqual([
    false,
    true,
    false,
    false,
    false,
    false,
    false
  ])
})
