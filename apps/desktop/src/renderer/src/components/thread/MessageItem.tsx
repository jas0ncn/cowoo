import { type Agent, type Message } from '@cowoo/shared'
import { Children, isValidElement, memo, useCallback, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isInlineCodeFilePath } from '@/components/files/message-link-target'
import { WorkspaceLink, linkMessageText, markdownLinkUrl } from '@/components/files/WorkspaceLink'
import {
  EMPTY_REHYPE_PLUGINS,
  hasMarkdownMath,
  withMathRehypePlugins,
  withMathRemarkPlugins
} from '@/components/markdown/markdown-math'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { AgentContactPopover } from './AgentContactPopover'
import { renderTextWithMentions } from './AgentMentionText'
import { MessageAssigneeRow, resolveMessageRecipientAgents } from './MessageAssigneeRow'
import { MessageOriginBadge } from './MessageOriginBadge'
import { ReferenceLabel } from './ReferenceLabel'
import { ExecutionTraceFold } from './ExecutionTraceFold'
import { SessionResumeRetry } from './SessionResumeRetry'
import { MessageTurnStatus } from './MessageTurnStatus'
import { MessageAttachmentGallery } from './MessageAttachmentGallery'
import { MessageDiffRefCards } from './MessageDiffRefCards'
import { MessageFileAttachments } from './MessageFileAttachments'
import { prepareUserMessageMarkdown } from './user-message-markdown'

const MessageMarkdown = memo(Markdown)
const REMARK_PLUGINS = [remarkGfm]

interface MessageItemProps {
  readonly projectId: string
  readonly message: Message
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly agentsByLowerName: ReadonlyMap<string, Agent>
  readonly mentionPattern: RegExp | null
  readonly isDirectChat?: boolean
}

export const MessageItem = memo(function MessageItem({
  projectId,
  message,
  agentsById,
  agentsByLowerName,
  mentionPattern,
  isDirectChat
}: MessageItemProps) {
  const { t } = useTranslation()
  const isStreaming = message.status === 'streaming'
  const userMarkdown = useMemo(
    () => (message.senderType === 'user' ? prepareUserMessageMarkdown(message.content) : null),
    [message.senderType, message.content]
  )

  const workspace = useMemo(
    () => ({ projectId, threadId: message.threadId }),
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
          if (typeof path === 'string' && isInlineCodeFilePath(path)) {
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
      ...(userMarkdown?.pre && { pre: userMarkdown.pre }),
      a: ({ href, children }) => {
        const reference = href ? userMarkdown?.references.get(href) : undefined
        return reference ? (
          <ReferenceLabel mention={reference.mention} workspace={workspace} />
        ) : (
          <WorkspaceLink workspace={workspace} href={href}>
            {children}
          </WorkspaceLink>
        )
      }
    }
  }, [workspace, renderText, userMarkdown])

  const transformUrl = useCallback(
    (url: string, key: string) =>
      key === 'href' && userMarkdown?.references.has(url) ? url : markdownLinkUrl(url, key),
    [userMarkdown]
  )
  const renderReply = useCallback(
    (text: string) => {
      // Defer KaTeX while streaming so mid-token formulas don't re-parse on every delta.
      const math = !isStreaming && hasMarkdownMath(text)
      return (
        <MessageMarkdown
          remarkPlugins={withMathRemarkPlugins(REMARK_PLUGINS, math)}
          rehypePlugins={withMathRehypePlugins(EMPTY_REHYPE_PLUGINS, math)}
          urlTransform={transformUrl}
          components={markdownComponents}
        >
          {text}
        </MessageMarkdown>
      )
    },
    [markdownComponents, transformUrl, isStreaming]
  )

  if (userMarkdown) {
    const recipients = resolveMessageRecipientAgents(agentsById, message)
    const attachments = message.attachments ?? []

    return (
      <div data-message-id={message.id} className="flex flex-col items-end gap-1 py-2">
        {!isDirectChat && <MessageAssigneeRow agents={recipients} origin={message.origin} />}
        <div className="chat-content flex min-w-0 max-w-[82%] flex-col gap-2 rounded-2xl bg-muted/85 p-3 text-sm leading-relaxed text-foreground">
          <MessageDiffRefCards
            projectId={projectId}
            threadId={message.threadId}
            refs={message.diffReferences ?? []}
          />
          <MessageAttachmentGallery threadId={message.threadId} attachments={attachments} />
          <MessageFileAttachments
            projectId={projectId}
            threadId={message.threadId}
            attachments={attachments}
          />
          {userMarkdown.text && (
            <div className="prose-cowoo select-text overflow-x-auto break-words">
              {renderReply(userMarkdown.text)}
            </div>
          )}
        </div>
        {isDirectChat && <MessageOriginBadge origin={message.origin} />}
      </div>
    )
  }

  const sender = message.senderAgentId ? agentsById.get(message.senderAgentId) : undefined

  return (
    <div data-message-id={message.id} className="relative py-2.5">
      {sender && (
        <AgentContactPopover agent={sender} threadId={message.threadId}>
          <button
            type="button"
            aria-label={sender.name}
            className="absolute right-full top-3 mr-3 rounded-[28%] transition hover:opacity-85"
          >
            <AgentAvatar agent={sender} />
          </button>
        </AgentContactPopover>
      )}

      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-1 pt-1">
          {sender ? (
            <AgentContactPopover agent={sender} threadId={message.threadId}>
              <button
                type="button"
                className="text-sm font-semibold text-foreground underline-offset-2 transition hover:underline"
              >
                {sender.name}
              </button>
            </AgentContactPopover>
          ) : (
            <span className="text-sm font-semibold text-foreground">
              {t('agent.genericName', 'Agent')}
            </span>
          )}
          {message.status === 'error' && (
            <span className="text-xs font-medium text-destructive">
              {t('workspace.error', 'Error')}
            </span>
          )}
          {message.status === 'aborted' && (
            <span className="text-xs text-muted-foreground">
              {t('workspace.aborted', 'Stopped')}
            </span>
          )}
          <MessageTurnStatus
            threadId={message.threadId}
            messageId={message.id}
            agentName={sender?.name ?? t('agent.genericName')}
            status={message.status}
            startedAt={message.createdAt}
            completedAt={message.completedAt}
          />
        </div>

        <ExecutionTraceFold
          messageId={message.id}
          renderReply={renderReply}
          steps={message.steps}
          streaming={isStreaming}
        />

        {message.content && (
          <div
            className={
              message.status === 'error'
                ? 'select-text rounded-lg bg-destructive/5 px-3 py-2 text-sm text-destructive'
                : 'chat-content prose-cowoo select-text text-sm leading-[1.65] text-foreground'
            }
          >
            {message.status === 'error' ? (
              message.resumeFailure ? (
                <SessionResumeRetry engine={sender?.engine} message={message} />
              ) : (
                message.content
              )
            ) : (
              renderReply(message.content)
            )}
          </div>
        )}
      </div>
    </div>
  )
})
