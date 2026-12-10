import { isValidElement, memo, useMemo, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import remarkFrontmatter from 'remark-frontmatter'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownCodeBlock } from '@/components/markdown/MarkdownCodeBlock'
import { MarkdownCode } from './MarkdownCode'
import { MermaidDiagram } from './MermaidDiagram'
import { WorkspaceImage } from './WorkspaceImage'
import { markdownLinkUrl, WorkspaceLink } from './WorkspaceLink'
import type { BrowserWorkspace } from './use-workspace-file-request'
import {
  EMPTY_REHYPE_PLUGINS,
  hasMarkdownMath,
  withMathRehypePlugins,
  withMathRemarkPlugins
} from '@/components/markdown/markdown-math'

const plugins = [remarkFrontmatter, remarkGfm]
function isMermaidBlock(children: ReactNode): boolean {
  const list = Array.isArray(children) ? children : [children]
  return list.some((child) => isValidElement(child) && child.type === MermaidDiagram)
}
export const FileMarkdown = memo(function FileMarkdown({
  text,
  path,
  projectId,
  threadId
}: BrowserWorkspace & { text: string; path: string }) {
  const { t } = useTranslation()
  const options = useMemo<ComponentProps<typeof Markdown>['remarkRehypeOptions']>(
    () => ({
      handlers: {
        yaml: (_, node) => ({
          type: 'element',
          tagName: 'details',
          properties: {},
          children: [
            {
              type: 'element',
              tagName: 'summary',
              properties: { className: ['cursor-pointer', 'text-xs', 'text-muted-foreground'] },
              children: [{ type: 'text', value: t('files.frontmatter') }]
            },
            {
              type: 'element',
              tagName: 'pre',
              properties: {},
              children: [{ type: 'text', value: node.value }]
            }
          ]
        })
      }
    }),
    [t]
  )
  const components = useMemo<Components>(() => {
    const workspace = { projectId, threadId }
    return {
      table: ({ children }) => (
        <div className="overflow-x-auto">
          <table>{children}</table>
        </div>
      ),
      code: ({ className, children }) =>
        className?.startsWith('language-') && typeof children === 'string' ? (
          className.slice(9) === 'mermaid' ? (
            <MermaidDiagram code={children} />
          ) : (
            <MarkdownCode key={children} text={children} language={className.slice(9)} />
          )
        ) : (
          <code>{children}</code>
        ),
      pre: ({ children, node }) =>
        isMermaidBlock(children) ? (
          <>{children}</>
        ) : (
          <MarkdownCodeBlock node={node}>{children}</MarkdownCodeBlock>
        ),
      img: ({ src, alt }) => (
        <WorkspaceImage
          workspace={workspace}
          sourceFile={path}
          src={typeof src === 'string' ? src : ''}
          alt={alt}
        />
      ),
      a: ({ href, children }) => (
        <WorkspaceLink workspace={workspace} sourceFile={path} href={href}>
          {children}
        </WorkspaceLink>
      )
    }
  }, [projectId, threadId, path])
  const math = hasMarkdownMath(text)
  return (
    <article className="prose-cowoo chat-content select-text break-words p-4">
      <Markdown
        remarkRehypeOptions={options}
        remarkPlugins={withMathRemarkPlugins(plugins, math)}
        rehypePlugins={withMathRehypePlugins(EMPTY_REHYPE_PLUGINS, math)}
        components={components}
        urlTransform={markdownLinkUrl}
      >
        {text}
      </Markdown>
    </article>
  )
})
