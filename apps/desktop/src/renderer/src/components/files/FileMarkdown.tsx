import { memo, useMemo, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import remarkFrontmatter from 'remark-frontmatter'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { MarkdownCode } from './MarkdownCode'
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
          <MarkdownCode key={children} text={children} language={className.slice(9)} />
        ) : (
          <code>{children}</code>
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
