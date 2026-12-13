import { displayStructuredAgentMentions, type Agent } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'

export function MessageReplyLink({
  threadId,
  sourceId,
  agents
}: {
  threadId: string
  sourceId: string
  agents: ReadonlyMap<string, Agent>
}) {
  const { t } = useTranslation()
  const source = useThreadMessagesStore((s) =>
    s.messagesByThread[threadId]?.find((m) => m.id === sourceId)
  )
  if (!source)
    return <span className="text-xs text-muted-foreground">{t('workspace.replyUnavailable')}</span>
  const name = source.senderAgentId
    ? (agents.get(source.senderAgentId)?.name ?? t('agent.genericName'))
    : t('workspace.replyYou')
  const preview =
    source.content.trim() ||
    source.attachments?.map((file) => file.name).join(', ') ||
    source.diffReferences?.[0]?.path
  return (
    <button
      type="button"
      title={t('workspace.jumpToQuote')}
      className="mb-2 block max-w-full rounded-r-sm border-l-2 border-brand-text/50 bg-background/60 px-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-ring"
      onClick={() => useComposerDiffRefsStore.getState().jumpToMessage(threadId, sourceId, 0)}
    >
      <span className="line-clamp-2 [overflow-wrap:anywhere]">
        <strong>{name}</strong> ·{' '}
        {displayStructuredAgentMentions(preview || t('workspace.quoteMessage'))}
      </span>
    </button>
  )
}
