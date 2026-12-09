import type { PendingInteraction } from '@cowoo/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { useThreadInteractionsStore } from './thread-interactions-store'

function makeApproval(requestId: string, threadId: string): PendingInteraction {
  return {
    requestId,
    kind: 'approval',
    threadId,
    messageId: `msg-${requestId}`,
    agentId: 'agent-1',
    title: `Approve ${requestId}`,
    action: 'Bash',
    options: [{ id: 'allow_once', label: 'Allow once', kind: 'allow_once' }],
    createdAt: 100
  }
}

beforeEach(() => {
  useThreadInteractionsStore.setState({ interactionsByThread: {}, busyRequestId: null })
})

describe('thread-interactions-store', () => {
  it('replays live WS add and remove deltas on top of HTTP snapshot without race loss or resurrection', () => {
    const store = useThreadInteractionsStore.getState()
    const token = store.beginSync()

    // While HTTP status-summary is in flight, a new request arrives and an old one resolves over WS.
    store.addInteraction(makeApproval('req-live', 't1'))
    store.removeInteraction('t2', 'req-resolved')

    // Snapshot contains stale req-resolved and pre-existing req-base, but not req-live.
    store.hydrateAll([makeApproval('req-base', 't1'), makeApproval('req-resolved', 't2')], token)

    const byThread = useThreadInteractionsStore.getState().interactionsByThread
    expect(byThread['t1']?.map((item) => item.requestId)).toEqual(['req-base', 'req-live'])
    expect(byThread['t2']).toBeUndefined()
  })

  it('ignores stale out-of-order sync tokens and clears removed threads cleanly', () => {
    const store = useThreadInteractionsStore.getState()
    const olderToken = store.beginSync()
    const newerToken = store.beginSync()

    store.hydrateAll([makeApproval('req-new', 't1')], newerToken)
    store.hydrateAll([makeApproval('req-old', 't2')], olderToken)

    expect(Object.keys(useThreadInteractionsStore.getState().interactionsByThread)).toEqual(['t1'])

    store.addInteraction(makeApproval('req-3', 't3'))
    store.clearThread('t1')
    expect(useThreadInteractionsStore.getState().interactionsByThread['t1']).toBeUndefined()
    expect(useThreadInteractionsStore.getState().interactionsByThread['t3']).toHaveLength(1)

    store.clearThreads(['t3'])
    expect(useThreadInteractionsStore.getState().interactionsByThread).toEqual({})
  })
})
