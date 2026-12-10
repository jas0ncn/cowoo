import type { Message } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { groupTimelineMessages, messageOrder } from '@/state/thread-message-order'
import {
  computeEntryUnreadSnapshot,
  findFirstLiveUnreadMessageId,
  getLatestTerminalCompletedAt,
  resolveTimelineJumpState
} from './thread-unread-snapshot'

function makeMsg(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    threadId: 't1',
    senderType: 'agent',
    senderAgentId: 'a1',
    targetAgentId: null,
    content: 'Hi',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: 1000,
    completedAt: 2000,
    ...overrides
  }
}

describe('thread-unread-snapshot', () => {
  it('computes entry snapshot excluding non-terminal/user/welcome messages and handles same-ms composite cursors', () => {
    const messages: Message[] = [
      makeMsg({ id: 'welcome', completedAt: null }),
      makeMsg({ id: 'user-1', senderType: 'user', completedAt: 1500 }),
      makeMsg({ id: 'sys-1', senderType: 'system', completedAt: 1600 }),
      makeMsg({ id: 'read-1', completedAt: 2000 }),
      makeMsg({ id: 'same-a', completedAt: 3000 }),
      makeMsg({ id: 'same-b', completedAt: 3000 }),
      makeMsg({ id: 'err-1', status: 'error', completedAt: 4000 }),
      makeMsg({ id: 'abort-1', status: 'aborted', completedAt: 4500 }),
      makeMsg({ id: 'stream-1', status: 'streaming', completedAt: null })
    ]

    // Numeric cursor at 2000 -> first unread is same-a, total 3 (same-a, same-b, err-1).
    expect(computeEntryUnreadSnapshot(messages, { at: 2000, id: null })).toEqual({
      firstUnreadMessageId: 'same-a',
      initialUnreadCount: 3,
      entryCursor: { at: 2000, id: null }
    })

    // Partial read cursor at (3000, 'same-a') -> resumes at same-b with 2 unread!
    expect(computeEntryUnreadSnapshot(messages, { at: 3000, id: 'same-a' })).toEqual({
      firstUnreadMessageId: 'same-b',
      initialUnreadCount: 2,
      entryCursor: { at: 3000, id: 'same-a' }
    })
    expect(findFirstLiveUnreadMessageId(messages, { at: 3000, id: 'same-b' })).toBe('err-1')
    expect(computeEntryUnreadSnapshot(messages, { at: 4000, id: null })).toBeNull()
    expect(getLatestTerminalCompletedAt(messages)).toBe(4000)
  })

  it('counts a single agent turn with send_message publications once across grouped timeline rows', () => {
    const rawMessages: Message[] = [
      makeMsg({
        id: 'u-1',
        senderType: 'user',
        senderAgentId: null,
        content: '@Lead stop',
        createdAt: 1000,
        completedAt: 1000
      }),
      makeMsg({
        id: 'lead-turn',
        turnAnchor: true,
        content: '',
        createdAt: 1001,
        completedAt: 1100,
        activity: {
          explored: 1,
          edits: 0,
          commands: 1,
          memoryUpdated: false,
          memoryFailed: false,
          other: 1
        }
      }),
      makeMsg({
        id: 'lead-pub',
        turnId: 'lead-turn',
        content: 'Stopped local dev.',
        createdAt: 1090,
        completedAt: 1090
      }),
      makeMsg({
        id: 'u-2',
        senderType: 'user',
        senderAgentId: null,
        content: '@Research what are others saying?',
        createdAt: 2000,
        completedAt: 2000
      }),
      makeMsg({
        id: 'research-turn',
        turnAnchor: true,
        content: '',
        createdAt: 2001,
        completedAt: 2050,
        activity: {
          explored: 3,
          edits: 0,
          commands: 1,
          memoryUpdated: false,
          memoryFailed: false,
          other: 1
        }
      }),
      makeMsg({
        id: 'research-pub',
        turnId: 'research-turn',
        content: 'Here is what I found.',
        createdAt: 2045,
        completedAt: 2045
      }),
      // Silent turn hidden by groupTimelineMessages must never inflate counts.
      makeMsg({
        id: 'silent-turn',
        turnAnchor: true,
        content: '',
        createdAt: 2060,
        completedAt: 2065
      }),
      // In-progress streaming turn with an early publication must not count until turn completion.
      makeMsg({
        id: 'streaming-turn',
        turnAnchor: true,
        content: '',
        status: 'streaming',
        createdAt: 2100,
        completedAt: null
      }),
      makeMsg({
        id: 'streaming-pub',
        turnId: 'streaming-turn',
        content: 'Checking now...',
        createdAt: 2110,
        completedAt: 2110
      })
    ]

    const rows = groupTimelineMessages(messageOrder(rawMessages))
    const visibleMessages = rows.flatMap((row) =>
      row.map(({ messageIndex }) => rawMessages[messageIndex]!)
    )

    expect(computeEntryUnreadSnapshot(visibleMessages, { at: 2000, id: null })).toEqual({
      firstUnreadMessageId: 'research-turn',
      initialUnreadCount: 1,
      entryCursor: { at: 2000, id: null }
    })
    expect(findFirstLiveUnreadMessageId(visibleMessages, { at: 2000, id: null })).toBe(
      'research-turn'
    )
    expect(getLatestTerminalCompletedAt(visibleMessages)).toBe(2050)
  })

  it('resolves all four Jump Pill states (A jump_to_unread, B unread_to_bottom, C scroll_to_bottom, hidden)', () => {
    // State A: viewport above first unread (targetStart > scrollTop + 0.5 * clientHeight).
    expect(
      resolveTimelineJumpState({
        liveUnreadCount: 3,
        awayFromBottom: true,
        targetStart: 1200,
        scrollTop: 200,
        clientHeight: 600
      })
    ).toBe('jump_to_unread')

    // State B: already inside/past unread zone with unread remaining below.
    expect(
      resolveTimelineJumpState({
        liveUnreadCount: 4,
        awayFromBottom: true,
        targetStart: 400,
        scrollTop: 300,
        clientHeight: 600
      })
    ).toBe('unread_to_bottom')

    // State C: 0 unread and scrolled away from bottom (> 80px).
    expect(
      resolveTimelineJumpState({
        liveUnreadCount: 0,
        awayFromBottom: true,
        targetStart: null,
        scrollTop: 200,
        clientHeight: 600
      })
    ).toBe('scroll_to_bottom')

    // Hidden: at bottom with 0 unread.
    expect(
      resolveTimelineJumpState({
        liveUnreadCount: 0,
        awayFromBottom: false,
        targetStart: null,
        scrollTop: 800,
        clientHeight: 600
      })
    ).toBe('hidden')
  })
})
