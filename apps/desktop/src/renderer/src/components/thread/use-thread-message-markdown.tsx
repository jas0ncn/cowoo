import {
  mentionName,
  normalizeAgentNameKey,
  parseThreadLink,
  structuredAgentMentions,
  type Agent,
  type Message
} from '@cowoo/shared'
import { Children, isValidElement, memo, useCallback, useMemo, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isInlineCodeFilePath, messageLinkTarget } from '@/components/files/message-link-target'
import { WorkspaceImage } from '@/components/files/WorkspaceImage'
import { WorkspaceLink, linkMessageText, markdownLinkUrl } from '@/components/files/WorkspaceLink'
import {
  CHAT_CODE_BLOCK_MAX_LINES,
  MarkdownCodeBlock
} from '@/components/markdown/MarkdownCodeBlock'
import {
  EMPTY_REHYPE_PLUGINS,
  hasMarkdownMath,
  withMathRehypePlugins,
  withMathRemarkPlugins
} from '@/components/markdown/markdown-math'
import { renderTextWithMentions } from './AgentMentionText'
import { ConversationThreadLink } from './ConversationThreadLink'
import { PublishedMention } from './PublishedMention'
import { SessionReferenceChip } from './SessionReferenceChip'
import { ReferenceLabel } from './ReferenceLabel'
import { splitMessageComments } from './message-markdown-comments'
import { prepareUserMessageMarkdown } from './user-message-markdown'

const MessageMarkdown = memo(Markdown)
const REMARK_PLUGINS = [remarkGfm]

function ChatCodeBlock(props: Parameters<typeof MarkdownCodeBlock>[0]) {
  return <MarkdownCodeBlock {...props} maxLines={CHAT_CODE_BLOCK_MAX_LINES} />
}

function markdownWithAgentMentions(text: string, messageId: string): string {
  let result = text
  for (const { name, index, length } of structuredAgentMentions(text).toReversed()) {
    const label = name.replace(/[\\[\]]/g, '\\$&')
    const target = encodeURIComponent(name).replace(/[()]/g, (char) =>
      char === '(' ? '%28' : '%29'
    )
    result = `${result.slice(0, index)}[@${label}](cowoo-mention:${encodeURIComponent(messageId)}/${target})${result.slice(index + length)}`
  }
  return result
}

export function useThreadMessageMarkdown(
  projectId: string | null,
  message: Message,
  agentsByLowerName: ReadonlyMap<string, Agent>,
  mentionPattern: RegExp | null
) {
  const isStreaming = message.status === 'streaming'
  const userMarkdown = useMemo(() => {
    if (message.senderType !== 'user') return null
    const { text, comments } = splitMessageComments(message.content)
    return { ...prepareUserMessageMarkdown(text), comments }
  }, [message.senderType, message.content])

  const workspace = useMemo(
    () => (projectId ? { projectId, threadId: message.threadId } : null),
    [projectId, message.threadId]
  )
  const renderText = useCallback(
    (part: string) => renderTextWithMentions(part, agentsByLowerName, mentionPattern),
    [agentsByLowerName, mentionPattern]
  )
  const markdownComponents = useMemo<Components>(() => {
    const decorate = (children: ReactNode) =>
      Children.map(children, (child) => {
        if (typeof child === 'string') return linkMessageText(child, workspace, renderText)
        if (isValidElement<{ children: ReactNode }>(child) && child.type === 'code') {
          const path = child.props.children
          if (workspace && typeof path === 'string' && isInlineCodeFilePath(path)) {
            return (
              <WorkspaceLink workspace={workspace} href={path}>
                {child}
              </WorkspaceLink>
            )
          }
        }
        return child
      })
    return {
      p: ({ children }) => <p className="whitespace-pre-line">{decorate(children)}</p>,
      strong: ({ children }) => <strong>{decorate(children)}</strong>,
      em: ({ children }) => <em>{decorate(children)}</em>,
      li: ({ children }) => <li>{decorate(children)}</li>,
      pre: userMarkdown?.pre ?? ChatCodeBlock,
      img: ({ node: _node, src, alt, ...props }) => {
        if (typeof src === 'string' && /^file:/i.test(src)) {
          return workspace ? (
            <WorkspaceImage inline workspace={workspace} src={src} alt={alt} />
          ) : (
            alt
          )
        }

        return src ? <img {...props} src={src} alt={alt} /> : alt
      },
      a: ({ href, children }) => {
        if (href && parseThreadLink(href))
          return <ConversationThreadLink href={href}>{children}</ConversationThreadLink>

        const mention = href?.match(/^cowoo-mention:([\w-]+)\/((?:[\w.!~*'-]|%[0-9a-f]{2})+)$/i)
        if (mention) {
          let name: string
          try {
            name = decodeURIComponent(mention[2]!)
          } catch {
            return children
          }
          return (
            <PublishedMention
              agent={agentsByLowerName.get(normalizeAgentNameKey(name))}
              name={name}
              threadId={message.threadId}
              messageId={decodeURIComponent(mention[1]!)}
            />
          )
        }
        const reference = href ? userMarkdown?.references.get(href) : undefined
        if (!workspace && reference?.mention.kind === 'session') {
          return (
            <SessionReferenceChip
              mention={reference.mention}
              label={mentionName(reference.mention)}
              workspace={null}
            />
          )
        }
        return reference && workspace ? (
          <ReferenceLabel mention={reference.mention} workspace={workspace} />
        ) : (
          <WorkspaceLink workspace={workspace} href={href}>
            {children}
          </WorkspaceLink>
        )
      }
    }
  }, [workspace, renderText, userMarkdown, agentsByLowerName, message.threadId])

  const transformUrl = useCallback(
    (url: string, key: string) => {
      if (message.senderType === 'agent' && key === 'src' && /^file:/i.test(url)) {
        return messageLinkTarget(url)?.kind === 'file' ? url : ''
      }

      return key === 'href' &&
        (userMarkdown?.references.has(url) ||
          url.startsWith('cowoo-mention:') ||
          parseThreadLink(url))
        ? url
        : markdownLinkUrl(url, key)
    },
    [message.senderType, userMarkdown]
  )
  const renderReply = useCallback(
    (text: string, id = message.id) => {
      // Defer KaTeX while streaming so mid-token formulas don't re-parse on every delta.
      const math = !isStreaming && hasMarkdownMath(text)
      return (
        <MessageMarkdown
          remarkPlugins={withMathRemarkPlugins(REMARK_PLUGINS, math)}
          rehypePlugins={withMathRehypePlugins(EMPTY_REHYPE_PLUGINS, math)}
          urlTransform={transformUrl}
          components={markdownComponents}
        >
          {markdownWithAgentMentions(text, id)}
        </MessageMarkdown>
      )
    },
    [markdownComponents, transformUrl, isStreaming, message.id]
  )

  return { userMarkdown, renderReply }
}
