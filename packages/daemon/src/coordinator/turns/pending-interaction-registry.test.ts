import { describe, expect, it } from 'vitest'
import {
  PendingInteractionRegistry,
  eventToPendingInteraction
} from './pending-interaction-registry.js'

function makeApproval(requestId: string, threadId: string, createdAt: number) {
  return eventToPendingInteraction(
    {
      type: 'permission_request',
      requestId,
      action: 'Bash',
      title: `Action ${requestId}`
    },
    { threadId, messageId: `msg-${requestId}`, agentId: 'a1', nowMs: createdAt }
  )!
}

describe('PendingInteractionRegistry', () => {
  it('tracks multi-agent interactions per thread and cleans up on turn finish', () => {
    const registry = new PendingInteractionRegistry()

    const feAsk = eventToPendingInteraction(
      {
        type: 'ask_user_request',
        requestId: 'req-fe',
        questions: [
          {
            id: 'q1',
            header: 'Theme',
            question: 'Dark or light?',
            options: [{ label: 'Dark' }, { label: 'Light' }],
            multiSelect: false,
            allowOther: true,
            isSecret: false
          }
        ]
      },
      { threadId: 't1', messageId: 'm1', agentId: 'agent-fe', nowMs: 100 }
    )
    const beApprove = eventToPendingInteraction(
      {
        type: 'permission_request',
        requestId: 'req-be',
        action: 'Bash',
        title: 'Run pnpm test',
        detail: { command: 'pnpm test' }
      },
      { threadId: 't1', messageId: 'm2', agentId: 'agent-be', nowMs: 200 }
    )

    expect(feAsk).not.toBeNull()
    expect(beApprove).not.toBeNull()
    registry.register(feAsk!, 'claude-sdk')
    registry.register(beApprove!, 'codex-app-server')

    const listed = registry.listForThread('t1')
    expect(listed.map((i) => `${i.agentId}:${i.kind}`)).toEqual([
      'agent-fe:ask_user',
      'agent-be:approval'
    ])

    const taken = registry.take('req-fe')
    expect(taken?.transport).toBe('claude-sdk')
    expect(registry.take('req-fe')).toBeNull()

    const cleaned = registry.clearForMessage('m2')
    expect(cleaned.map((i) => i.requestId)).toEqual(['req-be'])
    expect(registry.listForThread('t1')).toEqual([])
  })

  it('lists all pending interactions deterministically by (createdAt, requestId) across threads', () => {
    const registry = new PendingInteractionRegistry()

    registry.register(makeApproval('req-b', 't2', 200), 'claude-sdk')
    registry.register(makeApproval('req-a', 't1', 200), 'claude-sdk')
    registry.register(makeApproval('req-0', 't1', 100), 'codex-app-server')

    expect(registry.listAll().map((item) => item.requestId)).toEqual(['req-0', 'req-a', 'req-b'])
    expect(registry.listForThread('t1').map((item) => item.requestId)).toEqual(['req-0', 'req-a'])

    // Removing one of two parallel interactions keeps the thread waiting until all are resolved.
    registry.take('req-0')
    expect(registry.listForThread('t1').map((item) => item.requestId)).toEqual(['req-a'])
    expect(registry.listAll().map((item) => item.requestId)).toEqual(['req-a', 'req-b'])
  })
})
