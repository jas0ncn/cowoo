import type { Message } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { groupTimelineMessages, messageOrder } from './thread-message-order'

function makeMessage(overrides: Partial<Message> & Pick<Message, 'id'>): Message {
  return {
    threadId: 'thread-1',
    senderType: 'agent',
    senderAgentId: 'agent-1',
    targetAgentId: null,
    content: '',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: 1000,
    completedAt: 2000,
    ...overrides
  }
}

function makeActivity(
  overrides?: Partial<NonNullable<Message['activity']>>
): NonNullable<Message['activity']> {
  return {
    explored: 0,
    edits: 0,
    commands: 0,
    memoryUpdated: false,
    memoryFailed: false,
    other: 0,
    ...overrides
  }
}

describe('thread-message-order', () => {
  it('hides completed discussion turn anchors with activity when no public message was published', () => {
    const messages: Message[] = [
      makeMessage({
        id: 'user-1',
        senderType: 'user',
        senderAgentId: null,
        content: 'Start discussion',
        createdAt: 1000,
        completedAt: 1000
      }),
      makeMessage({
        id: 'core-discussion-turn',
        senderAgentId: 'core',
        turnAnchor: true,
        discussionId: 'disc-1',
        activity: makeActivity({ commands: 1 }),
        createdAt: 1100,
        completedAt: 1500
      }),
      makeMessage({
        id: 'desktop-discussion-turn',
        senderAgentId: 'desktop',
        turnAnchor: true,
        discussionId: 'disc-1',
        activity: makeActivity({ other: 5 }),
        createdAt: 1200,
        completedAt: 1600
      })
    ]

    const rows = groupTimelineMessages(messageOrder(messages))
    expect(rows.map((row) => row.map((entry) => entry.id))).toEqual([['user-1']])
  })

  it('still attaches a completed discussion turn anchor to its public publication', () => {
    const messages: Message[] = [
      makeMessage({
        id: 'lead-turn',
        senderAgentId: 'lead',
        turnAnchor: true,
        discussionId: 'disc-1',
        activity: makeActivity({ other: 2 }),
        createdAt: 1000,
        completedAt: 2000
      }),
      makeMessage({
        id: 'lead-summary',
        senderAgentId: 'lead',
        turnId: 'lead-turn',
        content: 'Final summary',
        createdAt: 1900,
        completedAt: 1900
      })
    ]

    const rows = groupTimelineMessages(messageOrder(messages))
    expect(rows.map((row) => row.map((entry) => entry.id))).toEqual([['lead-turn', 'lead-summary']])
  })

  it('keeps non-discussion completed turn anchors with activity visible as before', () => {
    const messages: Message[] = [
      makeMessage({
        id: 'normal-turn',
        senderAgentId: 'core',
        turnAnchor: true,
        activity: makeActivity({ commands: 1 }),
        createdAt: 1000,
        completedAt: 1500
      })
    ]

    const rows = groupTimelineMessages(messageOrder(messages))
    expect(rows.map((row) => row.map((entry) => entry.id))).toEqual([['normal-turn']])
  })

  it('includes system messages carrying discussionNotice in timeline order', () => {
    const messages: Message[] = [
      makeMessage({
        id: 'user-1',
        senderType: 'user',
        senderAgentId: null,
        content: 'Discuss this',
        createdAt: 1000,
        completedAt: 1000
      }),
      makeMessage({
        id: 'notice-open',
        senderType: 'system',
        senderAgentId: null,
        createdAt: 1100,
        completedAt: 1100,
        discussionNotice: {
          kind: 'opened',
          discussionId: 'disc-1',
          topic: 'API contract',
          agentId: 'lead',
          agentName: 'Lead'
        }
      }),
      makeMessage({
        id: 'notice-close',
        senderType: 'system',
        senderAgentId: null,
        createdAt: 1200,
        completedAt: 1200,
        discussionNotice: {
          kind: 'closed',
          discussionId: 'disc-1',
          topic: 'API contract',
          agentId: 'core',
          agentName: 'Core'
        }
      })
    ]

    const rows = groupTimelineMessages(messageOrder(messages))
    expect(rows.map((row) => row.map((entry) => entry.id))).toEqual([
      ['user-1'],
      ['notice-open'],
      ['notice-close']
    ])
  })

  it('places a persisted agent switch notice before the turn it announces', () => {
    const messages: Message[] = [
      makeMessage({
        id: 'user-1',
        senderType: 'user',
        senderAgentId: null,
        content: 'Continue',
        createdAt: 1000,
        completedAt: 1000
      }),
      makeMessage({
        id: 'switch-turn',
        senderAgentId: 'lead',
        turnAnchor: true,
        createdAt: 1100,
        completedAt: 2000
      }),
      makeMessage({
        id: 'switch-notice',
        senderType: 'system',
        senderAgentId: null,
        createdAt: 1200,
        completedAt: 1200,
        agentSwitchNotice: {
          id: 'handoff-1',
          agentId: 'lead',
          agentName: 'Lead',
          turnId: 'switch-turn',
          engineChanged: true,
          modelChanged: true,
          previousEngine: 'claude',
          previousEngineName: 'Claude Code',
          nextEngine: 'codex',
          nextEngineName: 'Codex',
          previousModel: 'sonnet',
          previousModelName: 'Sonnet',
          nextModel: 'gpt-5',
          nextModelName: 'GPT-5'
        }
      }),
      makeMessage({
        id: 'switch-reply',
        senderAgentId: 'lead',
        turnId: 'switch-turn',
        content: 'Continuing',
        createdAt: 1900,
        completedAt: 1900
      })
    ]

    const late = messages.map((m) => (m.agentSwitchNotice ? { ...m, createdAt: 2500 } : m))
    const rows = groupTimelineMessages(messageOrder(late))
    expect(rows.map((row) => row.map((entry) => entry.id))).toEqual([
      ['user-1'],
      ['switch-notice'],
      ['switch-turn', 'switch-reply']
    ])
  })

  it('hides aborted turn anchors while keeping their published messages visible', () => {
    const messages: Message[] = [
      makeMessage({
        id: 'user-1',
        senderType: 'user',
        senderAgentId: null,
        content: 'Review this',
        createdAt: 1000,
        completedAt: 1000
      }),
      makeMessage({
        id: 'stopped',
        senderAgentId: 'core',
        turnAnchor: true,
        status: 'aborted',
        activity: makeActivity({ commands: 2 }),
        createdAt: 1100,
        completedAt: 1900
      }),
      makeMessage({
        id: 'partial',
        senderAgentId: 'core',
        turnId: 'stopped',
        content: 'Partial result',
        createdAt: 1500,
        completedAt: 1500
      })
    ]

    const rows = groupTimelineMessages(messageOrder(messages))
    expect(rows.map((row) => row.map((entry) => entry.id))).toEqual([['user-1'], ['partial']])
  })
})
