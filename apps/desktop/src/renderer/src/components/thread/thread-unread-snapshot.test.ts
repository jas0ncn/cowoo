import type { Message } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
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
