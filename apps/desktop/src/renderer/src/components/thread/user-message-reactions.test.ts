import type { Message } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { deriveMessageReactions, deriveWorkingAgentIdsForMessage } from './user-message-reactions'

function makeMessage(overrides: Partial<Message> & Pick<Message, 'id' | 'senderType'>): Message {
  return {
    threadId: 'thread-1',
    senderAgentId: null,
    targetAgentId: null,
    content: '',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: 1000,
    completedAt: 1000,
    ...overrides
  }
}

describe('user-message-reactions', () => {
  it('derives eyes reaction for a streaming turnAnchor matching replyToMessageId', () => {
    const messages = [
      makeMessage({ id: 'u1', senderType: 'user', targetAgentId: 'a1', content: 'hi' }),
      makeMessage({
        id: 't1',
        senderType: 'agent',
        senderAgentId: 'a1',
        turnAnchor: true,
        status: 'streaming',
        replyToMessageId: 'u1',
        completedAt: null
      })
    ]

    expect(deriveWorkingAgentIdsForMessage(messages, 'u1')).toEqual(['a1'])
    expect(deriveMessageReactions(messages, 'u1')).toEqual([
      { emoji: '👀', actorType: 'agent', actorId: 'a1' }
    ])
    expect(deriveMessageReactions(messages, 'u2')).toEqual([])
  })

  it('derives eyes reaction for natively steered user messages', () => {
    const messages = [
      makeMessage({ id: 'u1', senderType: 'user', targetAgentId: 'a1' }),
      makeMessage({ id: 'u2', senderType: 'user', targetAgentId: 'a1' }),
      makeMessage({
        id: 't1',
        senderType: 'agent',
        senderAgentId: 'a1',
        turnAnchor: true,
        status: 'streaming',
        replyToMessageId: 'u1',
        steeredMessageIds: ['u2'],
        completedAt: null
      })
    ]

    expect(deriveWorkingAgentIdsForMessage(messages, 'u1')).toEqual(['a1'])
    expect(deriveWorkingAgentIdsForMessage(messages, 'u2')).toEqual(['a1'])
  })

  it('deduplicates same agent and preserves multiple distinct agents in order', () => {
    const messages = [
      makeMessage({ id: 'u1', senderType: 'user' }),
      makeMessage({
        id: 't1',
        senderType: 'agent',
        senderAgentId: 'a1',
        turnAnchor: true,
        status: 'streaming',
        replyToMessageId: 'u1',
        completedAt: null
      }),
      makeMessage({
        id: 't2',
        senderType: 'agent',
        senderAgentId: 'a1',
        turnAnchor: true,
        status: 'streaming',
        steeredMessageIds: ['u1'],
        completedAt: null
      }),
      makeMessage({
        id: 't3',
        senderType: 'agent',
        senderAgentId: 'a2',
        turnAnchor: true,
        status: 'streaming',
        replyToMessageId: 'u1',
        completedAt: null
      })
    ]

    expect(deriveWorkingAgentIdsForMessage(messages, 'u1')).toEqual(['a1', 'a2'])
  })

  it('ignores non-streaming turns and non-anchor agent publications', () => {
    const messages = [
      makeMessage({ id: 'u1', senderType: 'user' }),
      makeMessage({
        id: 't1',
        senderType: 'agent',
        senderAgentId: 'a1',
        turnAnchor: true,
        status: 'done',
        replyToMessageId: 'u1'
      }),
      makeMessage({
        id: 't2',
        senderType: 'agent',
        senderAgentId: 'a2',
        turnAnchor: true,
        status: 'aborted',
        replyToMessageId: 'u1'
      }),
      makeMessage({
        id: 't3',
        senderType: 'agent',
        senderAgentId: 'a3',
        turnAnchor: true,
        status: 'error',
        replyToMessageId: 'u1'
      }),
      makeMessage({
        id: 'p1',
        senderType: 'agent',
        senderAgentId: 'a4',
        turnAnchor: false,
        status: 'streaming',
        replyToMessageId: 'u1',
        completedAt: null
      })
    ]

    expect(deriveWorkingAgentIdsForMessage(messages, 'u1')).toEqual([])
    expect(deriveMessageReactions(undefined, 'u1')).toEqual([])
  })
})
