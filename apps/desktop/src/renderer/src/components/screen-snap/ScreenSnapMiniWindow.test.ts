import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { ScreenSnapRecentSession } from '@cowoo/shared'
import { ScreenSnapChatHeader } from './ScreenSnapChatHeader'
import { adjustMarquee } from './ScreenSnapMarqueeBox'
import { ScreenSnapRecallBar } from './ScreenSnapRecallBar'
import type { useScreenSnapThread } from './use-screen-snap-thread'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('./ScreenSnapStatusAvatar', () => ({ ScreenSnapStatusAvatar: () => null }))
vi.stubGlobal('window', { cowooDesktop: {} })
afterEach(() => vi.useRealTimers())

it('orders close, switch conversation and open main from left to right', () => {
  const session = { roster: [], selectTarget: vi.fn(), openMain: vi.fn() } as unknown as ReturnType<
    typeof useScreenSnapThread
  >
  const html = renderToStaticMarkup(
    createElement(ScreenSnapChatHeader, { session, open: false, onOpen: vi.fn(), sending: false })
  )
  const order = ['close', 'target', 'openMain'].map((key) =>
    html.indexOf(`aria-label="screenSnap.${key}"`)
  )
  expect(order[0]).toBeGreaterThan(0)
  expect(order[1]).toBeGreaterThan(order[0]!)
  expect(order[2]).toBeGreaterThan(order[1]!)
  expect(html.match(/<button\b/g)).toHaveLength(3)
})

it.each(['working', 'read', 'unread'] as const)(
  'recalls a recent %s conversation with the same expand action',
  (status) => {
    const session: ScreenSnapRecentSession = {
      threadId: 'thread',
      projectId: 'project',
      agentId: 'agent',
      agentName: 'Archivist',
      agentScope: 'project',
      status,
      unreadCount: status === 'unread' ? 1 : 0,
      updatedAt: Date.now()
    }
    const html = renderToStaticMarkup(createElement(ScreenSnapRecallBar, { session }))
    expect(html).toContain('screenSnap.expandWindow')
    expect(html).toContain(
      status === 'working' ? 'screenSnap.recallWorking' : 'screenSnap.recallReplied'
    )
    expect(
      renderToStaticMarkup(
        createElement(ScreenSnapRecallBar, {
          session: { ...session, updatedAt: Date.now() - 31 * 60_000 }
        })
      )
    ).toBe('')
  }
)

it('keeps marquee moves on-screen and prevents opposing handles from crossing', () => {
  const rect = { x: 55, y: 40, width: 80, height: 60 }
  const screen = { width: 200, height: 150 }
  expect(adjustMarquee(rect, { x: 150, y: -70 }, 0, 0, screen)).toEqual({ ...rect, x: 120, y: 0 })
  expect(adjustMarquee(rect, { x: 150, y: 120 }, -1, -1, screen)).toEqual({
    x: 127,
    y: 92,
    width: 8,
    height: 8
  })
  expect(adjustMarquee(rect, { x: 150, y: 120 }, 1, 1, screen)).toEqual({
    ...rect,
    width: 145,
    height: 110
  })
})
