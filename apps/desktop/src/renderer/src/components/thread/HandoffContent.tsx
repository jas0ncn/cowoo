import { Children, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { WorkspaceLink, markdownLinkUrl, linkMessageText } from '@/components/files/WorkspaceLink'
import { messageLinkTarget } from '@/components/files/message-link-target'
import {
  EMPTY_REHYPE_PLUGINS,
  hasMarkdownMath,
  withMathRehypePlugins,
  withMathRemarkPlugins
} from '@/components/markdown/markdown-math'
import type { BrowserWorkspace } from '@/components/files/use-workspace-file-request'

const plugins = [remarkGfm]
const citation =
  /(?<![\w@/])((?:[\w./~\\-]+[\\/])?[\w.-]+\.[a-z][\w-]*)((?::\d+|#L\d+)(?:(?:\/|、\s*):\d+)*)/gi

export function HandoffContent({
  content,
  refs,
  workspace
}: {
  content: string
  refs: readonly string[]
  workspace: BrowserWorkspace
}) {
  const paths = new Set(
    refs.flatMap((ref) => {
      const target = messageLinkTarget(ref)
      return target?.kind === 'file' ? [target.path] : []
    })
  )
  function resolve(href: string) {
    const target = messageLinkTarget(href)
    if (target?.kind !== 'file' || paths.has(target.path) || /^(?:[~/]|[a-z]:)/i.test(target.path))
      return href
    const suffix = '/' + target.path.replace(/^\.\//, '')
    const matches = [...paths].filter((path) => path.endsWith(suffix))
    return matches.length === 1 ? matches[0] + (target.line ? `:${target.line}` : '') : href
  }
  function linkText(text: string): ReactNode {
    const result: ReactNode[] = []
    let end = 0
    for (const match of text.matchAll(citation)) {
      result.push(linkMessageText(text.slice(end, match.index), workspace, (part) => part, resolve))
      const file = match[1]!,
        locations = match[2]!
      let offset = 0
      for (const line of locations.matchAll(/:\d+|#L\d+/g)) {
        result.push(
          locations.slice(offset, line.index),
          <WorkspaceLink
            key={`${match.index}-${line.index}`}
            workspace={workspace}
            href={resolve(file + line[0])}
          >
            {offset === 0 ? file + line[0] : line[0]}
          </WorkspaceLink>
        )
        offset = line.index + line[0].length
      }
      end = match.index + match[0].length
    }
    result.push(linkMessageText(text.slice(end), workspace, (part) => part, resolve))
    return result
  }
  const decorate = (children: ReactNode) =>
    Children.map(children, (child) => (typeof child === 'string' ? linkText(child) : child))
  const math = hasMarkdownMath(content)
  return (
    <div className="prose-cowoo break-words text-[13px] leading-relaxed">
      <Markdown
        remarkPlugins={withMathRemarkPlugins(plugins, math)}
        rehypePlugins={withMathRehypePlugins(EMPTY_REHYPE_PLUGINS, math)}
        urlTransform={markdownLinkUrl}
        components={{
          p: ({ children }) => <p className="whitespace-pre-line">{decorate(children)}</p>,
          li: ({ children }) => <li>{decorate(children)}</li>,
          code: ({ children, className }) => (
            <code className={className}>
              {className || typeof children !== 'string' || children.includes('\n')
                ? children
                : decorate(children)}
            </code>
          ),
          a: ({ href, children }) => (
            <WorkspaceLink href={resolve(href ?? '')} workspace={workspace}>
              {children}
            </WorkspaceLink>
          )
        }}
      >
        {content}
      </Markdown>
    </div>
  )
}
