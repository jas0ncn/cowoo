import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import { expect, it, vi } from 'vitest'
import { FileMarkdown } from '@/components/files/FileMarkdown'
import { prepareUserMessageMarkdown } from '@/components/thread/user-message-markdown'
import { MarkdownCodeBlock } from './MarkdownCodeBlock'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key })
}))

vi.mock('@/components/files/WorkspaceImage', () => ({ WorkspaceImage: () => null }))
vi.mock('@/components/files/WorkspaceLink', () => ({
  WorkspaceLink: () => null,
  markdownLinkUrl: (url: string) => url
}))

it('adds one button per code block without adding one to inline code or front matter', () => {
  const html = renderToStaticMarkup(
    createElement(FileMarkdown, {
      text: '---\ntitle: Test\n---\n\n`inline`\n\n```js\n  const x = 1\n```\n\n```\nplain\n```',
      path: 'readme.md',
      projectId: 'project',
      threadId: 'thread'
    })
  )

  expect(html.match(/aria-label="Copy code"/g)).toHaveLength(2)
  expect(html).toContain('<code>inline</code>')
  expect(html).toContain('<code>  const x = 1\n</code>')
})

it('locates rendered text, formatted selections, and individual code lines in the source', () => {
  const html = renderToStaticMarkup(
    createElement(FileMarkdown, {
      text: '# Title\n\nFirst line\nsecond **highlight**\n\n```js\none\ntwo\n```',
      sourceLines: true,
      path: 'note.md',
      projectId: 'p',
      threadId: 't'
    })
  )
  expect(html).toContain('data-source-line="4">second ')
  expect(html).toContain('data-source-line="4">highlight')
  expect(html).toContain('data-source-line="8">two\n')
})

it('keeps the original code text when chat prepares workspace references', () => {
  const { text, pre } = prepareUserMessageMarkdown('    @[file:src%2Fmain.ts]')
  const html = renderToStaticMarkup(
    createElement(Markdown, { components: { pre: pre ?? MarkdownCodeBlock }, children: text })
  )

  expect(html).toContain('aria-label="Copy code"')
  expect(html).toContain('<code>@[file:src%2Fmain.ts]\n</code>')
})

it('collapses chat code blocks longer than 10 lines', () => {
  const longCode = Array.from({ length: 11 }, (_, index) => `line ${index + 1}`).join('\n')
  const html = renderToStaticMarkup(
    createElement(Markdown, {
      components: {
        pre: (props) => createElement(MarkdownCodeBlock, { ...props, maxLines: 10 })
      },
      children: `\`\`\`\n${longCode}\n\`\`\``
    })
  )
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('>Expand<')
  expect(html).toContain('max-height:calc(10 * 1.55em + 1.5rem + 2px)')

  const { text, pre } = prepareUserMessageMarkdown(
    `@[file:src%2Fmain.ts]\n\n\`\`\`\n${longCode}\n\`\`\``
  )
  const userHtml = renderToStaticMarkup(
    createElement(Markdown, { components: { pre: pre ?? MarkdownCodeBlock }, children: text })
  )
  expect(userHtml).toContain('aria-expanded="false"')
  expect(userHtml).toContain('>Expand<')
})

it('keeps chat code blocks of 10 lines or fewer fully visible', () => {
  const shortCode = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join('\n')
  const html = renderToStaticMarkup(
    createElement(Markdown, {
      components: {
        pre: (props) => createElement(MarkdownCodeBlock, { ...props, maxLines: 10 })
      },
      children: `\`\`\`\n${shortCode}\n\`\`\``
    })
  )
  expect(html).not.toContain('aria-expanded')
  expect(html).not.toContain('max-height')
})

it('does not collapse code blocks in file previews', () => {
  const longCode = Array.from({ length: 11 }, (_, index) => `line ${index + 1}`).join('\n')
  const html = renderToStaticMarkup(
    createElement(FileMarkdown, {
      text: `\`\`\`\n${longCode}\n\`\`\``,
      path: 'readme.md',
      projectId: 'project',
      threadId: 'thread'
    })
  )
  expect(html).not.toContain('aria-expanded')
  expect(html).not.toContain('max-height')
})
