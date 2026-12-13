import { structuredAgentMentions, type Agent, type Message } from '@cowoo/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar, agentToneClass } from '@/components/sidebar/AgentAvatar'
import { AgentContactPopover } from './AgentContactPopover'
import { TurnActivitySummary } from './TurnActivitySummary'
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
  readonly completion?: Message
}

export const MessageItem = memo(function MessageItem({
  projectId,
  message,
  agentsById,
  agentsByLowerName,
  mentionPattern,
  completion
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
      <div data-message-id={message.id} className="flex justify-end py-2">
        <div className="chat-content flex min-w-0 max-w-[82%] flex-col gap-2 rounded-2xl bg-brand-soft p-3 text-sm leading-relaxed text-foreground">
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
          <MessageAttachmentGallery threadId={message.threadId} attachments={attachments} />
          <MessageFileAttachments
            projectId={projectId}
            threadId={message.threadId}
            attachments={attachments}
          />
          <MarkdownCommentChips
            comments={userMarkdown.comments}
            workspace={{ projectId, threadId: message.threadId }}
          />
          {userMarkdown.text && (
            <div
              data-quote-source={message.id}
              className="prose-cowoo select-text overflow-x-auto break-words"
            >
              {renderReply(userMarkdown.text)}
            </div>
          )}
        </div>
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
                className={`text-sm font-semibold underline-offset-2 transition hover:underline ${agentToneClass(sender)}`}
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
          />
        </div>

        {message.senderType === 'agent' && !message.turnId && (
          <TurnActivitySummary message={message} renderReply={renderReply} />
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

        {message.content && (!message.turnAnchor || message.status === 'error') && (
          <div
            className={
              message.status === 'error'
                ? 'select-text rounded-lg bg-destructive/5 px-3 py-2 text-sm text-destructive'
                : 'w-fit min-w-0 max-w-full rounded-xl bg-muted/60 px-3 py-2.5'
            }
          >
            {message.status === 'error' ? (
              message.resumeFailure ? (
                <SessionResumeRetry engine={sender?.engine} message={message} />
              ) : (
                message.content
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
                  className="chat-content prose-cowoo select-text overflow-x-auto text-sm leading-[1.65] text-foreground"
                >
                  {renderReply(message.content)}
                </div>
              </>
            )}
          </div>
        )}
        {completion && (
          <div data-message-id={completion.id}>
            <TurnActivitySummary message={completion} renderReply={renderReply} />
          </div>
        )}
      </div>
    </div>
  )
})
