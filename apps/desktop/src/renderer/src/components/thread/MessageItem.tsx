import { MessageArtifactCards } from './MessageArtifactCards'
import { CHIEF_AGENT_ID, structuredAgentMentions, type Agent, type Message } from '@cowoo/shared'
import { memo } from 'react'
import { cn } from '@/lib/class-names'
import { useTranslation } from 'react-i18next'
import { AgentAvatar, agentToneClass } from '@/components/avatar/AgentAvatar'
import { PopoverAnchor } from '@/components/ui/popover'
import { ChiefAvatar } from '@/components/chief/ChiefAvatar'
import { AgentContactPopover } from './AgentContactPopover'
import { LiveTurnSummary } from './TurnActivitySummary'
import { useTurnActivity } from './use-turn-activity'
import { PendingMentionDelivery } from './PublishedMention'
import { EMPTY_HANDOFFS, useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { SessionResumeRetry } from './SessionResumeRetry'
import { MessageTurnStatus } from './MessageTurnStatus'
import { MessageScreenContextChip } from './MessageScreenContextChip'
import { MessageUserAttachments } from './MessageUserAttachments'
import { MarkdownCommentChips } from './MarkdownCommentChips'
import { MessageReplyLink } from './MessageReplyLink'
import { MessageQuoteCard } from './MessageQuoteCard'
import { MessageDiffRefCards } from './MessageDiffRefCards'
import { useThreadMessageMarkdown } from './use-thread-message-markdown'

interface MessageItemProps {
  readonly projectId: string | null
  readonly message: Message
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly agentsByLowerName: ReadonlyMap<string, Agent>
  readonly mentionPattern: RegExp | null
  readonly isDirectChat?: boolean
  readonly continuation?: boolean
  readonly scrollableTrace?: boolean
}

export const MessageItem = memo(function MessageItem({
  projectId,
  message,
  agentsById,
  agentsByLowerName,
  mentionPattern,
  continuation,
  scrollableTrace
}: MessageItemProps) {
  const { t } = useTranslation()
  const handoffs = useThreadHandoffsStore(
    (s) => s.handoffsByThread[message.threadId] ?? EMPTY_HANDOFFS
  )
  const activity = useTurnActivity(message)
  const { userMarkdown, renderReply } = useThreadMessageMarkdown(
    projectId,
    message,
    agentsByLowerName,
    mentionPattern
  )

  if (userMarkdown) {
    const workspace = projectId ? { projectId, threadId: message.threadId } : null

    return (
      <div data-message-id={message.id} className="flex flex-col items-end gap-2 pt-2 pb-2.5">
        <MessageUserAttachments projectId={projectId} message={message} />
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
          {message.quote && <MessageQuoteCard threadId={message.threadId} quote={message.quote} />}
          {workspace && (
            <>
              <MessageDiffRefCards {...workspace} refs={message.diffReferences ?? []} />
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
    )
  }

  const failed = message.status === 'error'
  const working = activity !== 'idle'
  const sender = message.senderAgentId ? agentsById.get(message.senderAgentId) : undefined
  const chiefSender = !sender && message.senderAgentId === CHIEF_AGENT_ID
  const agentName =
    sender?.name ?? (chiefSender ? t('chief.name', 'Woo') : t('agent.genericName', 'Agent'))
  const identity = sender ? (
    <AgentContactPopover agent={sender} threadId={message.threadId}>
      <button
        type="button"
        className={cn(
          'relative inline-flex min-w-0 items-center gap-2 text-sm font-semibold underline-offset-2 transition hover:underline',
          working && 'max-w-[40%]',
          agentToneClass(sender)
        )}
      >
        <PopoverAnchor asChild>
          <span className="message-sender-avatar inline-flex size-8 shrink-0">
            <AgentAvatar agent={sender} activity={activity} className="size-full" />
          </span>
        </PopoverAnchor>
        <span className="truncate">{agentName}</span>
      </button>
    </AgentContactPopover>
  ) : (
    <span className="relative inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-foreground">
      {chiefSender && (
        <ChiefAvatar
          activity={activity}
          still={!working}
          className="message-sender-avatar size-8"
        />
      )}
      {agentName}
    </span>
  )

  return (
    <div
      data-message-id={message.id}
      className={cn('relative', working ? 'py-1' : continuation ? 'pb-2.5' : 'pt-12 pb-2.5')}
    >
      <div className="min-w-0 space-y-1.5">
        {working ? (
          <LiveTurnSummary
            message={message}
            renderReply={renderReply}
            waiting={activity === 'waiting'}
            identity={identity}
            scrollable={scrollableTrace}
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
            <div className="flex items-center gap-1">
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
                : chiefSender
                  ? 'px-0 py-1'
                  : 'bg-muted'
            )}
          >
            {failed ? (
              projectId && message.resumeFailure ? (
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
