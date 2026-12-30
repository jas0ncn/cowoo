import { displayStructuredAgentMentions, type MessageQuote } from '@cowoo/shared'
import { useThreadDiscussionsStore } from '@/state/thread-discussions-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { agentToneClass } from '@/components/avatar/AgentAvatar'
import { jumpToDiscussionQuote } from './discussion/discussion-quote-builder'
import { cn } from '@/lib/class-names'
import { MessagesSquare, ChevronDown, Quote, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { setComposerQuote, useComposerQuotes } from '@/state/composer-quotes'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'

export function ComposerQuoteCard({
  projectId,
  draftKey,
  threadId
}: {
  projectId?: string | null
  draftKey: string
  threadId: string
}) {
  const quote = useComposerQuotes((s) => s.drafts[draftKey])
  return (
    quote && (
      <MessageQuoteCard
        quote={quote}
        projectId={projectId}
        threadId={threadId}
        remove={() => setComposerQuote(draftKey)}
      />
    )
  )
}

export function MessageQuoteCard({
  projectId,
  quote,
  threadId,
  remove
}: {
  projectId?: string | null
  quote: MessageQuote
  threadId: string
  remove?: () => void
}) {
  const { t } = useTranslation()
  const meta = quote.discussion
  const liveStatus = useThreadDiscussionsStore((s) =>
    meta
      ? s.discussionsByThread[threadId]?.find((d) => d.id === meta.discussionId)?.status
      : undefined
  )
  const agents = useWorkspaceStore((s) =>
    meta && projectId ? s.agentsByProject[projectId] : undefined
  )
  const archived = liveStatus ? liveStatus === 'closed' : meta?.archived
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (!missing) return
    const timer = setTimeout(() => setMissing(false), 3000)
    return () => clearTimeout(timer)
  }, [missing])
  function name(id: string, label: string) {
    const agent = agents?.find((a) => a.id === id)
    return <span className={agent && agentToneClass(agent)}>{label}</span>
  }
  async function jump() {
    if (!meta)
      return useComposerDiffRefsStore
        .getState()
        .jumpToMessage(threadId, quote.sourceMessageId, quote.parts[0]?.offset ?? 0)
    const daemon = useWorkspaceStore.getState().daemon
    const ok =
      daemon &&
      projectId &&
      (await jumpToDiscussionQuote(daemon, projectId, threadId, quote).catch(() => false))
    setMissing(!ok)
  }
  const text = quote.parts.map((part) => part.text).join('\n\n')
  const paragraphs = (quote.scope === 'selection' ? text : displayStructuredAgentMentions(text))
    .split(/\r?\n(?:[\t ]*\r?\n)+/)
    .filter((paragraph) => paragraph.trim())
  const textId = useId()
  const body = useRef<HTMLSpanElement>(null)
  const [overflows, setOverflows] = useState(false)
  const [expandedQuote, setExpandedQuote] = useState<MessageQuote>()
  const expanded = expandedQuote === quote && overflows
  useLayoutEffect(() => {
    const element = body.current
    if (!element) return
    function measure() {
      if (element) {
        const lineHeight = parseFloat(getComputedStyle(element).lineHeight)
        setOverflows(element.scrollHeight > lineHeight * 4 + 1)
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [text])
  return (
    <div
      className={cn(
        'mb-1 flex w-fit min-w-0 max-w-full items-start gap-1 rounded-lg border border-border/60 bg-muted/30 px-1 py-0.5 text-xs text-muted-foreground',
        meta && 'border-l-[2.5px]',
        meta && (archived ? 'border-l-brand/55' : 'border-l-brand')
      )}
    >
      <div className="flex min-w-0 flex-col items-start">
        <button
          type="button"
          title={t('workspace.jumpToQuote')}
          className="flex max-w-full min-w-0 items-start gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:text-foreground focus-visible:outline-ring"
          onClick={jump}
        >
          {meta ? (
            <MessagesSquare className="mt-px size-3.5 shrink-0 text-brand-text" />
          ) : (
            <Quote className="mt-px size-3.5 shrink-0 text-brand-text" aria-hidden="true" />
          )}
          <span className="flex min-w-0 flex-col gap-1">
            {meta && (
              <span className="flex max-w-full flex-wrap items-center gap-1 text-[11px]">
                <span className="rounded bg-brand-soft px-1 text-brand-text">
                  {t(quote.scope === 'selection' ? 'discussion.excerpt' : 'discussion.source')}
                </span>{' '}
                ·{' '}
                <span title={meta.topic} className="max-w-44 truncate">
                  {meta.topic}
                </span>{' '}
                ·{name(meta.fromAgentId, meta.fromAgentName)} →{' '}
                {name(meta.toAgentId, meta.toAgentName)} ·{' '}
                {new Date(meta.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false
                })}
                {archived && <> · {t('discussion.archived')}</>}
              </span>
            )}
            <span
              ref={body}
              id={textId}
              className={`min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] leading-4 ${expanded ? '' : 'max-h-[4lh] overflow-hidden'}`}
            >
              {paragraphs.map((paragraph, index) => (
                <span key={index} className="block mt-1.5 first:mt-0">
                  {paragraph}
                </span>
              ))}
            </span>
          </span>
        </button>
        {missing && (
          <span role="status" className="px-2 py-1">
            {t('discussion.snapshot')}
          </span>
        )}
        {overflows && (
          <button
            type="button"
            aria-controls={textId}
            aria-expanded={expanded}
            onClick={() => setExpandedQuote(expanded ? undefined : quote)}
            className="ml-7 inline-flex items-center gap-1 rounded px-0.5 pb-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-ring"
          >
            {t(expanded ? 'workspace.collapseQuote' : 'workspace.expandQuote')}
            <ChevronDown aria-hidden="true" className={`size-3 ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
      {remove && (
        <button
          type="button"
          aria-label={t('workspace.removeQuote')}
          title={t('workspace.removeQuote')}
          onClick={remove}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-ring"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
