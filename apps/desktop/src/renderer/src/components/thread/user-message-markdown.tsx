import { workspaceMentions, type WorkspaceMention } from '@cowoo/shared'
import { Children, cloneElement, isValidElement } from 'react'
import type { Components } from 'react-markdown'
import {
  CHAT_CODE_BLOCK_MAX_LINES,
  MarkdownCodeBlock
} from '@/components/markdown/MarkdownCodeBlock'

type MessageReference = { mention: WorkspaceMention; token: string }

export function prepareUserMessageMarkdown(content: string): {
  text: string
  references: ReadonlyMap<string, MessageReference>
  pre?: Components['pre']
} {
  const references = new Map<string, MessageReference>()
  let text = ''
  let end = 0
  for (const { from, to, mention } of workspaceMentions(content)) {
    // Autolinks protect reference punctuation inside Markdown, including GFM tables.
    const href = `cowoo-reference:${from}`
    references.set(href, { mention, token: content.slice(from, to) })
    text += `${content.slice(end, from)}<${href}>`
    end = to
  }

  // The mention scanner can find references inside indented or nested code blocks.
  const pre: Components['pre'] = ({ children, node }) => (
    <MarkdownCodeBlock node={node} maxLines={CHAT_CODE_BLOCK_MAX_LINES}>
      {Children.map(children, (child) => {
        if (!isValidElement<{ children: string }>(child) || child.type !== 'code') return child
        const code = child.props.children.replace(
          /<(cowoo-reference:\d+)>/g,
          (match, href: string) => references.get(href)?.token ?? match
        )
        return cloneElement(child, {}, code)
      })}
    </MarkdownCodeBlock>
  )
  return { text: text + content.slice(end), references, pre: references.size ? pre : undefined }
}
