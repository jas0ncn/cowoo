import { describe, expect, it } from 'vitest'
import { ThreadTurnQueue } from './thread-turn-queue.js'

describe('ThreadTurnQueue', () => {
  it('enqueues per-agent turns, promotes steered items, and dequeues in order', () => {
    const queue = new ThreadTurnQueue()
    const a1 = queue.enqueue({ threadId: 't1', targetAgentId: 'agent-a', content: 'first A' })
    const b1 = queue.enqueue({ threadId: 't1', targetAgentId: 'agent-b', content: 'first B' })
    const a2 = queue.enqueue({ threadId: 't1', targetAgentId: 'agent-a', content: 'steer A' })

    expect(queue.list('t1').map((item) => item.id)).toEqual([a1.id, b1.id, a2.id])

    // Promoting a2 puts it ahead of a1 for agent-a without touching agent-b.
    queue.promoteToFrontForAgent('t1', a2.id)
    expect(queue.takeNextForAgent('t1', 'agent-a')?.id).toBe(a2.id)
    expect(queue.takeNextForAgent('t1', 'agent-b')?.id).toBe(b1.id)
    expect(queue.takeNextForAgent('t1', 'agent-a')?.id).toBe(a1.id)
    expect(queue.list('t1')).toEqual([])
  })
})
