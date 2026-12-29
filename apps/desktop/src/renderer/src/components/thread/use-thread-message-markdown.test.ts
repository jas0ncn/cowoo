import { mentionToken, WOO_THREAD_ID, type Message } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { useThreadMessageMarkdown } from './use-thread-message-markdown'

vi.mock('@/state/ui-shell-store', () => ({ useUiShellStore: vi.fn() }))

vi.mock('@/components/files/WorkspaceImage', () => ({
  WorkspaceImage: ({ src, workspace }: { src: string; workspace: { threadId: string } }) =>
    `preview:${workspace.threadId}:${src}`
}))

function renderImage(url: string) {
  function Reply() {
    const message = { senderType: 'agent', threadId: 'thread', id: 'id' } as Message
    return useThreadMessageMarkdown('project', message, new Map(), null).renderReply(
      `![design](${url})`
    )
  }

  return renderToStaticMarkup(createElement(Reply))
}

it('routes local agent images through the thread preview without exposing a file src', () => {
  const html = renderImage('file:///workspace/my%20design.png')

  expect(html).toContain('preview:thread:file:///workspace/my%20design.png')
  expect(html).not.toContain('<img')
})

it('rejects remote file hosts and preserves HTTPS images', () => {
  expect(renderImage('file://server/share.png')).toContain('>design</p>')
  expect(renderImage('https://example.org/design.png')).toContain(
    'src="https://example.org/design.png"'
  )
})

it.each(['cowoo:design', 'codex:design'])(
  'renders %s as an interactive reference in Woo',
  (path) => {
    function Reply() {
      const content = mentionToken({ kind: 'session', path, name: 'Design notes' })
      const message = { senderType: 'user', threadId: WOO_THREAD_ID, id: 'id', content } as Message
      const { renderReply, userMarkdown } = useThreadMessageMarkdown(null, message, new Map(), null)
      return renderReply(userMarkdown!.text)
    }
    const html = renderToStaticMarkup(createElement(Reply))
    expect(html).toContain('<button')
    expect(html).toContain('Design notes')
    expect(html).not.toContain('cowoo-reference:')
  }
)
