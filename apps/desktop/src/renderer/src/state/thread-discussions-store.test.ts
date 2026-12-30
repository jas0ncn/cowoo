import { describe, it, vi, expect, afterEach } from 'vitest'
import type { DaemonRuntimeInfo, DiscussionMessage, ThreadDiscussion } from '@cowoo/shared'
import { daemonFetch } from '../lib/daemon-client'
import { useThreadDiscussionsStore as store } from './thread-discussions-store'

vi.mock('../lib/daemon-client', () => ({ daemonFetch: vi.fn() }))
const daemon = {} as DaemonRuntimeInfo
const discussion = { id: 'd', threadId: 't', status: 'open', updatedAt: 1 } as ThreadDiscussion
const closed = { ...discussion, status: 'closed' as const, updatedAt: 2 }
function peer(
  id: string,
  deliveryStatus: DiscussionMessage['deliveryStatus'] = 'queued'
): DiscussionMessage {
  return {
    id,
    discussionId: 'd',
    threadId: 't',
    content: id,
    fromAgentId: 'a',
    toAgentId: 'b',
    createdAt: Number(id),
    deliveryStatus,
    dispatchedAt: null
  }
}
afterEach(() => {
  store.setState(store.getInitialState(), true)
  vi.resetAllMocks()
})
describe('discussion archive cache', () => {
  it('merges concurrent delivery updates and prepends without double counting', async () => {
    const s = store.getState()
    s.applyDiscussionUpsert(discussion)
    vi.mocked(daemonFetch).mockResolvedValueOnce({
      messages: [peer('2')],
      totalCount: 2,
      hasMore: true,
      nextBefore: 'cursor'
    })
    const loading = s.loadPeekMessages(daemon, 't', 'd')
    s.applyDiscussionMessageAdded('d', peer('2', 'dispatched'))
    s.applyDiscussionMessageAdded('d', peer('3'))
    await loading
    expect(store.getState().peekTotalCountByDiscussion.d).toBe(3)
    vi.mocked(daemonFetch).mockResolvedValueOnce({
      messages: [peer('1', 'pending_confirm'), peer('2')],
      totalCount: 3,
      hasMore: false
    })
    await s.loadPeekMessages(daemon, 't', 'd', { before: 'cursor' })
    s.applyDiscussionMessageAdded('d', peer('4'))
    s.applyDiscussionMessageAdded('d', peer('4'))
    expect(store.getState().peekTotalCountByDiscussion.d).toBe(4)
    s.applyDiscussionClosed(closed)
    expect(
      store.getState().peekMessagesByDiscussion.d?.map((m) => [m.id, m.deliveryStatus])
    ).toEqual([
      ['1', 'cancelled'],
      ['2', 'dispatched'],
      ['3', 'cancelled'],
      ['4', 'cancelled']
    ])
    s.clearThread('t')
    expect(store.getState().peekMessagesByDiscussion.d).toBeUndefined()
    expect(store.getState().peekTotalCountByDiscussion.d).toBeUndefined()
  })
  it('retains the page when force close wins the fetch race', async () => {
    const s = store.getState()
    s.applyDiscussionUpsert(discussion)
    const page = Promise.withResolvers<unknown>()
    vi.mocked(daemonFetch)
      .mockReturnValueOnce(page.promise)
      .mockResolvedValueOnce({ discussion: closed })
    const loading = s.loadPeekMessages(daemon, 't', 'd')
    await s.forceCloseDiscussion(daemon, 't', 'd')
    page.resolve({ messages: [peer('1')], hasMore: false, totalCount: 1 })
    await loading
    expect(store.getState().peekMessagesByDiscussion.d?.[0]?.deliveryStatus).toBe('cancelled')
  })
})
