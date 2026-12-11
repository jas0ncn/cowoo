import { memo, useMemo, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import remarkFrontmatter from 'remark-frontmatter'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownCodeBlock } from '@/components/markdown/MarkdownCodeBlock'
import { markdownSourceLines } from './markdown-source-lines'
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

const sourcePlugins = [markdownSourceLines]
const plugins = [remarkFrontmatter, remarkGfm]
export const FileMarkdown = memo(function FileMarkdown({
  text,
  path,
  projectId,
  threadId,
  sourceLines = false
}: BrowserWorkspace & { text: string; path: string; sourceLines?: boolean }) {
  const { t } = useTranslation()
  const options = useMemo<ComponentProps<typeof Markdown>['remarkRehypeOptions']>(
    () => ({
      handlers: {
        yaml: (_, node) => ({
          type: 'element',
          position: node.position,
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
              children:
                sourceLines && node.position
                  ? String(node.value)
                      .split('\n')
                      .map((value, index, lines) => ({
                        type: 'element',
                        tagName: 'span',
                        properties: { 'data-source-line': node.position!.start.line + 1 + index },
                        children: [
                          { type: 'text', value: value + (index + 1 < lines.length ? '\n' : '') }
                        ]
                      }))
                  : [{ type: 'text', value: node.value }]
            }
          ]
        })
      }
    }),
    [t, sourceLines]
  )
  const components = useMemo<Components>(() => {
    const workspace = { projectId, threadId }
    return {
      table: ({ children }) => (
        <div className="overflow-x-auto">
          <table>{children}</table>
        </div>
      ),
      code: ({ className, children, node }) => {
        const pos = node?.position
        const offset = pos?.start.offset
        const fenced = offset != null && /^(?:`{3,}|~{3,})/.test(text.slice(offset, offset + 3))
        const block = typeof children === 'string' && children.endsWith('\n')
        if (block && typeof children === 'string') {
          const language = className?.replace(/^language-/, '') ?? ''
          if (language === 'mermaid') {
            return (
              <div data-source-line={pos?.start.line} data-source-end={pos?.end.line}>
                <MermaidDiagram code={children} />
              </div>
            )
          }
          return (
            <MarkdownCode
              key={children}
              text={children}
              language={language}
              firstLine={sourceLines && pos ? pos.start.line + Number(fenced) : undefined}
            />
          )
        }
        return <code data-source-line={sourceLines ? pos?.start.line : undefined}>{children}</code>
      },
      pre: ({ children, node }) =>
        node?.children.some(
          (child) =>
            child.type === 'element' &&
            child.properties.className?.toString().includes('language-mermaid')
        ) ? (
          <>{children}</>
        ) : sourceLines && node?.position ? (
          <div data-source-line={node.position.start.line} data-source-end={node.position.end.line}>
            <MarkdownCodeBlock node={node}>{children}</MarkdownCodeBlock>
          </div>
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
  }, [projectId, threadId, path, sourceLines, text])
  const math = hasMarkdownMath(text)
  return (
    <article className="prose-cowoo chat-content select-text break-words p-4">
      <Markdown
        remarkRehypeOptions={options}
        remarkPlugins={withMathRemarkPlugins(plugins, math)}
        rehypePlugins={withMathRehypePlugins(
          sourceLines ? sourcePlugins : EMPTY_REHYPE_PLUGINS,
          math
        )}
        components={components}
        urlTransform={markdownLinkUrl}
      >
        {text}
      </Markdown>
    </article>
  )
})
