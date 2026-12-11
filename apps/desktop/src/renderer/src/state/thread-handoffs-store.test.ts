import type { DaemonRuntimeInfo, HandoffEvent } from '@cowoo/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useThreadHandoffsStore } from './thread-handoffs-store'

const DAEMON: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 43123,
  token: 'test-token-1234567890',
  startedAt: 1_000,
  appVersion: '0.14.1'
}

function makeHandoff(overrides: Partial<HandoffEvent> = {}): HandoffEvent {
  return {
    id: 'h-1',
    threadId: 'thread-a',
    sourceMessageId: 'msg-1',
    fromAgentId: 'agent-1',
    toAgentId: 'agent-2',
    pairKey: 'agent-1:agent-2',
    title: 'Need review',
    content: 'Please review changes',
    refs: [],
    status: 'pending_confirm',
    createdAt: 1_000,
    ...overrides
  }
}

beforeEach(() => {
  useThreadHandoffsStore.setState({
    handoffsByThread: {},
    guardReasonByHandoff: {},
    busyHandoffId: null
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useThreadHandoffsStore', () => {
  it('merges historical handoffs with newer in-flight applyHandoffUpdated updates', async () => {
    let resolveFetch!: (value: Response) => void
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve
          })
      )
    )

    const loadPromise = useThreadHandoffsStore.getState().loadHandoffs(DAEMON, 'thread-a')
    useThreadHandoffsStore.getState().applyHandoffUpdated(makeHandoff({ status: 'dispatched' }))

    resolveFetch(
      new Response(
        JSON.stringify({
          handoffs: [
            makeHandoff({ id: 'h-0', status: 'dispatched', createdAt: 500 }),
            makeHandoff({ status: 'pending_confirm' })
          ]
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        }
      )
    )
    await loadPromise

    const list = useThreadHandoffsStore.getState().handoffsByThread['thread-a']!
    expect(list.map((item) => item.id)).toEqual(['h-0', 'h-1'])
    expect(list[1]?.status).toBe('dispatched')
  })
})
