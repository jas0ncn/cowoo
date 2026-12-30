import type { Agent, Message } from '@cowoo/shared'
import { memo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MarkdownComment } from '@/state/markdown-comments'
import { MarkdownCommentChips } from './MarkdownCommentChips'
import { MessageArtifactSelectionChips } from './MessageArtifactSelectionChips'
import { MessageDiffRefCards } from './MessageDiffRefCards'
import { MessageQuoteCard } from './MessageQuoteCard'
import { MessageScreenContextChip } from './MessageScreenContextChip'
import { MessageUserAttachments } from './MessageUserAttachments'
import { UserMessageReactions } from './UserMessageReactions'

interface UserMessageBubbleProps {
  readonly projectId: string | null
  readonly message: Message
  readonly userMarkdown: {
    readonly text: string
    readonly comments: readonly MarkdownComment[]
  }
  readonly renderReply: (text: string, id?: string) => ReactNode
  readonly agentsById: ReadonlyMap<string, Agent>
}

export const UserMessageBubble = memo(function UserMessageBubble({
  projectId,
  message,
  userMarkdown,
  renderReply,
  agentsById
}: UserMessageBubbleProps) {
  const { t } = useTranslation()
  const workspace = projectId ? { projectId, threadId: message.threadId } : null
  const hasBubbleContent = Boolean(
    message.screenContext ||
    message.steerStatus ||
    message.quote ||
    (workspace && (message.diffReferences?.length ?? 0) > 0) ||
    (workspace && (message.artifactSelections?.length ?? 0) > 0) ||
    (workspace && userMarkdown.comments.length > 0) ||
    userMarkdown.text
  )

  const reactions = (
    <UserMessageReactions
      threadId={message.threadId}
      messageId={message.id}
      messageCreatedAt={message.createdAt}
      agentsById={agentsById}
    />
  )

  if (!hasBubbleContent) {
    return (
      <div data-message-id={message.id} className="flex flex-col items-end gap-2 pt-2 pb-2.5">
        <div className="flex w-full items-end justify-end gap-1.5">
          {reactions}
          <MessageUserAttachments projectId={projectId} message={message} />
        </div>
      </div>
    )
  }

  return (
    <div data-message-id={message.id} className="flex flex-col items-end gap-2 pt-2 pb-2.5">
      <MessageUserAttachments projectId={projectId} message={message} />
      <div className="flex w-full items-end justify-end gap-1.5">
        {reactions}
        <div className="chat-content flex min-w-0 max-w-[82%] flex-col gap-2 rounded-2xl bg-brand-soft py-3 px-4 text-sm leading-relaxed text-foreground empty:hidden">
          {message.screenContext && <MessageScreenContextChip message={message} />}
          {message.steerStatus && (
            <span className="text-xs text-muted-foreground" role="status">
              {t(
                message.steerStatus === 'pending'
                  ? 'workspace.steerPending'
                  : message.steerStatus === 'cancelled'
                    ? 'workspace.steerCancelled'
                    : 'workspace.steerUncertain'
              )}
            </span>
          )}
          {message.quote && (
            <MessageQuoteCard
              projectId={projectId}
              threadId={message.threadId}
              quote={message.quote}
            />
          )}
          {workspace && (
            <>
              <MessageDiffRefCards {...workspace} refs={message.diffReferences ?? []} />
              <MessageArtifactSelectionChips
                {...workspace}
                selections={message.artifactSelections ?? []}
              />
              <MarkdownCommentChips comments={userMarkdown.comments} workspace={workspace} />
            </>
          )}
          {userMarkdown.text && (
            <div
              data-quote-source={message.id}
              className="prose-cowoo message-markdown select-text overflow-x-auto break-words"
            >
              {renderReply(userMarkdown.text)}
            </div>
          )}
        </div>
      </div>
    </div>
  )
})
