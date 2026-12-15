import { MessageArtifactCards } from './MessageArtifactCards'
import { structuredAgentMentions, type Agent, type Message } from '@cowoo/shared'
import { memo } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslation } from 'react-i18next'
import { AgentAvatar, agentToneClass } from '@/components/avatar/AgentAvatar'
import { AgentContactPopover } from './AgentContactPopover'
import { CompletedTurnSummary, LiveTurnSummary } from './TurnActivitySummary'
import { PendingMentionDelivery } from './PublishedMention'
import { EMPTY_HANDOFFS, useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { SessionResumeRetry } from './SessionResumeRetry'
import { MessageTurnStatus } from './MessageTurnStatus'
import { MessageAttachmentGallery } from './MessageAttachmentGallery'
import { MarkdownCommentChips } from './MarkdownCommentChips'
import { MessageReplyLink } from './MessageReplyLink'
import { MessageQuoteCard } from './MessageQuoteCard'
import { MessageDiffRefCards } from './MessageDiffRefCards'
import { MessageFileAttachments } from './MessageFileAttachments'
import { useThreadMessageMarkdown } from './use-thread-message-markdown'

interface MessageItemProps {
  readonly projectId: string
  readonly message: Message
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly agentsByLowerName: ReadonlyMap<string, Agent>
  readonly mentionPattern: RegExp | null
  readonly isDirectChat?: boolean
  readonly continuation?: boolean
}

export const MessageItem = memo(function MessageItem({
  projectId,
  message,
  agentsById,
  agentsByLowerName,
  mentionPattern,
  continuation
}: MessageItemProps) {
  const { t } = useTranslation()
  const handoffs = useThreadHandoffsStore(
    (s) => s.handoffsByThread[message.threadId] ?? EMPTY_HANDOFFS
  )
  const { userMarkdown, renderReply } = useThreadMessageMarkdown(
    projectId,
    message,
    agentsByLowerName,
    mentionPattern
  )

  if (userMarkdown) {
    const attachments = message.attachments ?? []

    return (
      <div data-message-id={message.id} className="flex flex-col items-end gap-2 pt-2 pb-2.5">
        <MessageAttachmentGallery threadId={message.threadId} attachments={attachments} />
        <MessageFileAttachments
          projectId={projectId}
          threadId={message.threadId}
          attachments={attachments}
        />
        <div className="chat-content flex min-w-0 max-w-[82%] flex-col gap-2 rounded-2xl bg-brand-soft py-3 px-4 text-sm leading-relaxed text-foreground empty:hidden">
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
          {message.quote && <MessageQuoteCard threadId={message.threadId} quote={message.quote} />}
          <MessageDiffRefCards
            projectId={projectId}
            threadId={message.threadId}
            refs={message.diffReferences ?? []}
          />
          <MarkdownCommentChips
            comments={userMarkdown.comments}
            workspace={{ projectId, threadId: message.threadId }}
          />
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
    )
  }

  const failed = message.status === 'error'
  const working = message.senderType === 'agent' && message.status === 'streaming'
  const sender = message.senderAgentId ? agentsById.get(message.senderAgentId) : undefined
  const agentName = sender?.name ?? t('agent.genericName', 'Agent')
  const identity = sender ? (
    <AgentContactPopover agent={sender} threadId={message.threadId}>
      <button
        type="button"
        className={cn(
          'inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold underline-offset-2 transition hover:underline',
          working && 'max-w-[40%]',
          agentToneClass(sender)
        )}
      >
        {working && <AgentAvatar agent={sender} working className="size-6" />}
        <span className="truncate">{agentName}</span>
      </button>
    </AgentContactPopover>
  ) : (
    <span className="shrink-0 text-sm font-semibold text-foreground">{agentName}</span>
  )

  return (
    <div
      data-message-id={message.id}
      className={cn('relative', working ? 'py-1' : continuation ? 'pb-2.5' : 'py-2.5')}
    >
      {!working && !continuation && sender && (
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
        {working ? (
          <LiveTurnSummary
            message={message}
            renderReply={renderReply}
            identity={identity}
            controls={
              <MessageTurnStatus
                threadId={message.threadId}
                messageId={message.id}
                agentName={agentName}
              />
            }
          />
        ) : (
          !continuation && (
            <div className="flex items-center gap-1 pt-1">
              {identity}
              {failed && (
                <span className="text-xs font-medium text-destructive">
                  {t('workspace.error', 'Error')}
                </span>
              )}
              {message.status === 'aborted' && (
                <span className="text-xs text-muted-foreground">
                  {t('workspace.aborted', 'Stopped')}
                </span>
              )}
            </div>
          )
        )}

        {!working &&
          message.senderType === 'agent' &&
          !failed &&
          (message.turnAnchor || message.status !== 'done') && (
            <CompletedTurnSummary message={message} />
          )}
        {handoffs
          .filter(
            (handoff) =>
              handoff.sourceMessageId === message.id &&
              handoff.status === 'pending_confirm' &&
              !structuredAgentMentions(message.content).some(
                ({ name }) => agentsByLowerName.get(name.toLowerCase())?.id === handoff.toAgentId
              )
          )
          .map((handoff) => (
            <PendingMentionDelivery key={handoff.id} id={handoff.id} threadId={message.threadId} />
          ))}

        {(failed || (message.content && !message.turnAnchor)) && (
          <div
            className={cn(
              'w-fit min-w-0 max-w-full rounded-xl px-4 py-3',
              failed
                ? 'chat-content select-text bg-destructive/10 text-sm leading-[1.6] text-destructive [overflow-wrap:anywhere]'
                : 'bg-muted/30'
            )}
          >
            {failed ? (
              message.resumeFailure ? (
                <SessionResumeRetry engine={sender?.engine} message={message} />
              ) : (
                <div className="whitespace-pre-wrap">{message.content || t('workspace.error')}</div>
              )
            ) : (
              <>
                {message.replyToMessageId && (
                  <MessageReplyLink
                    threadId={message.threadId}
                    sourceId={message.replyToMessageId}
                    agents={agentsById}
                  />
                )}
                <div
                  data-quote-source={
                    message.status === 'done' && !message.turnAnchor ? message.id : undefined
                  }
                  className="chat-content prose-cowoo message-markdown select-text overflow-x-auto text-sm text-foreground"
                >
                  {renderReply(message.content)}
                </div>
              </>
            )}
          </div>
        )}
        {!working && message.senderType === 'agent' && (
          <MessageArtifactCards threadId={message.threadId} messageId={message.id} />
        )}
      </div>
    </div>
  )
})
