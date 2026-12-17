import type { Message } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, expect, it, vi } from 'vitest'
import { ScreenSnapWindow } from './ScreenSnapWindow'

const getMessages = vi.fn<() => Message[]>()

vi.mock('@/app-shell/use-document-theme', () => ({ useDocumentTheme: vi.fn() }))
vi.mock('@/components/thread/MessageReplyLink', () => ({
  MessageReplyLink: ({ sourceId }: { sourceId: string }) =>
    createElement('span', { 'data-reply-to': sourceId })
}))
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
      teammates: [
        { id: 'agent', name: 'Reviewer', scope: 'project', scopeSummary: 'Test reviewer' }
      ]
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

const agent = {
  ...history,
  senderType: 'agent' as const,
  senderAgentId: 'agent',
  targetAgentId: null
}
const anchor = { ...agent, id: 'turn', turnAnchor: true }
const publication = {
  ...agent,
  id: 'reply',
  turnId: anchor.id,
  content: 'Only answer',
  replyToMessageId: history.id
}

function renderChat(messages: Message[]) {
  getMessages.mockReturnValue(messages)
  return renderToStaticMarkup(createElement(ScreenSnapWindow, { route: 'screen-snap-panel' }))
}

it('renders only the publication and its reply link for a completed turn in the mini window', () => {
  const html = renderChat([history, anchor, publication])
  expect(html).not.toContain('data-message-id="turn"')
  expect(html.match(/message-sender-avatar/g)).toHaveLength(1)
  expect(html).toContain('data-message-id="reply"')
  expect(html).toContain('Only answer')
  expect(html).toContain('data-reply-to="history"')
})

it('keeps live progress and failures visible without exposing silent or stopped anchors', () => {
  const html = renderChat([
    { ...anchor, id: 'working', status: 'streaming', completedAt: null },
    { ...anchor, id: 'failed', status: 'error', content: 'Could not finish' },
    { ...anchor, id: 'stopped', status: 'aborted' },
    { ...anchor, id: 'silent' },
    {
      ...anchor,
      id: 'activity',
      activity: {
        explored: 0,
        edits: 0,
        commands: 1,
        other: 0,
        memoryUpdated: false,
        memoryFailed: false
      }
    }
  ])
  expect(html).toContain('role="timer"')
  expect(html).toContain('Could not finish')
  expect(html).not.toContain('data-message-id="stopped"')
  expect(html).not.toContain('data-message-id="silent"')
  expect(html).not.toContain('data-message-id="activity"')
})

it('keeps distinct publications from one turn together under one identity', () => {
  const html = renderChat([
    anchor,
    publication,
    { ...publication, id: 'follow-up', content: 'More detail' }
  ])
  expect(html.match(/message-sender-avatar/g)).toHaveLength(1)
  expect(html).toContain('Only answer')
  expect(html).toContain('More detail')
})
