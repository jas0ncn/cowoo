import {
  deriveScreenSnapReplyStatus,
  isRecentScreenSnapReply,
  type ScreenSnapRecentSession
} from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { QuickAskActivityTracker } from './quick-ask-activity-tracker.js'

function reply(
  threadId: string,
  status: ScreenSnapRecentSession['status']
): ScreenSnapRecentSession {
  return {
    threadId,
    status,
    agentId: 'a',
    agentName: 'Cowoo',
    agentScope: 'builtin',
    projectId: 'p',
    unreadCount: 0,
    updatedAt: Date.now()
  }
}

it('keeps three most recent questions and updates existing activity without adding unrelated threads', () => {
  const publish = vi.fn()
  const tracker = new QuickAskActivityTracker(publish)
  for (const id of ['a', 'b', 'c', 'd']) tracker.register(reply(id, 'working'))
  expect(tracker.recall('a')).toBeUndefined()
  expect(publish.mock.lastCall?.[0].map((item: ScreenSnapRecentSession) => item.threadId)).toEqual([
    'd',
    'c',
    'b'
  ])
  tracker.sync([{ threadId: 'b', status: 'waiting', unreadCount: 1 }])
  expect(tracker.recall('b')?.status).toBe('waiting')
  const count = publish.mock.calls.length
  tracker.sync([{ threadId: 'a', status: 'unread', unreadCount: 1 }])
  expect(publish).toHaveBeenCalledTimes(count)
})

it('gives waiting, working and unread indicators precedence in that order', () => {
  expect(deriveScreenSnapReplyStatus(true, true, 2)).toBe('waiting')
  expect(deriveScreenSnapReplyStatus(false, true, 2)).toBe('working')
  expect(deriveScreenSnapReplyStatus(false, false, 2)).toBe('unread')
  expect(deriveScreenSnapReplyStatus(false, false, 0)).toBe('read')
})

it('limits the shortcut recall strip to the last thirty minutes', () => {
  const session = { ...reply('a', 'read'), updatedAt: 1000 }
  expect(isRecentScreenSnapReply(session, 1000 + 30 * 60_000)).toBe(true)
  expect(isRecentScreenSnapReply(session, 1001 + 30 * 60_000)).toBe(false)
})
