import type { Message } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'
import { ScreenSnapWindow } from './ScreenSnapWindow'

const getMessages = vi.fn<() => Message[]>()

vi.mock('@/app-shell/use-document-theme', () => ({ useDocumentTheme: vi.fn() }))
vi.mock('./ScreenSnapStatusAvatar', () => ({ ScreenSnapStatusAvatar: () => null }))
vi.mock('./use-screen-snap-state', () => ({
  useScreenSnapState: () => ({ mode: 'chatting', recentSessions: [] })
}))
vi.mock('./use-screen-snap-thread', () => ({
  useScreenSnapThread: () => ({
    roster: [],
    target: { projectId: 'project', agentId: 'agent' },
    resolved: {
      project: { name: 'Test project' },
      agent: { id: 'agent', name: 'Reviewer' },
      teammates: []
    },
    messages: getMessages()
  })
}))

vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  vi.stubGlobal('window', { localStorage, cowooDesktop: { screenSnap: {} } })
})
afterAll(() => vi.unstubAllGlobals())

const history: Message = {
  id: 'history',
  threadId: 'thread',
  senderType: 'user',
  senderAgentId: null,
  targetAgentId: 'agent',
  content: '',
  steps: [],
  status: 'done',
  usage: null,
  createdAt: 1,
  completedAt: 2
}

it.each([
  {
    kind: 'web link',
    message: { content: '[Project](https://example.test)' },
    marker: 'href="https://example.test"'
  },
  {
    kind: 'file link',
    message: { senderType: 'agent', content: '[Report](/tmp/report.md)' },
    marker: 'href="/tmp/report.md"'
  },
  {
    kind: 'file attachment',
    message: {
      attachments: [
        {
          id: 'notes.txt',
          name: 'notes.txt',
          kind: 'file',
          mimeType: 'text/plain',
          size: 10,
          isText: true
        }
      ]
    },
    marker: 'notes'
  }
] satisfies { kind: string; message: Partial<Message>; marker: string }[])(
  'keeps the standalone panel usable after sending with a $kind in history',
  ({ message, marker }) => {
    getMessages.mockReturnValue([
      { ...history, ...message },
      { ...history, id: 'sent', content: 'New question' }
    ])
    const html = renderToStaticMarkup(
      createElement(ScreenSnapWindow, { route: 'screen-snap-panel' })
    )
    expect(html).toContain(marker)
    expect(html).toContain('New question')
    expect(html).toContain('<textarea')
    expect(html).toContain('<header')
  }
)
