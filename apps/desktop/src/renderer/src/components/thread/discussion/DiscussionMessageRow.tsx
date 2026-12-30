import type { Agent, DiscussionMessage, ThreadDiscussion } from '@cowoo/shared'
import { memo, useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Quote } from 'lucide-react'
import { AgentAvatar, agentToneClass } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { setComposerQuote } from '@/state/composer-quotes'
import { buildDiscussionQuote } from './discussion-quote-builder'
import { DiscussionMarkdownBody } from './DiscussionMarkdownBody'

export const DiscussionMessageRow = memo(function DiscussionMessageRow({
  message: m,
  discussion,
  projectId,
  draftKey,
  seq,
  agents,
  highlighted
}: {
  message: DiscussionMessage
  discussion: ThreadDiscussion
  projectId: string
  draftKey?: string
  seq: number
  agents: readonly Agent[]
  highlighted: boolean
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 1500)
      return () => clearTimeout(timer)
    }
  }, [copied])
  function party(id: string) {
    const agent = agents.find((a) => a.id === id)
    return (
      <span
        className={cn(
          'inline-flex min-w-0 items-center gap-1 font-medium',
          agent && agentToneClass(agent)
        )}
      >
        {agent && <AgentAvatar className="size-4 shrink-0" agent={agent} />}
        <span className="truncate">{agent?.name ?? id}</span>
      </span>
    )
  }
  const copy = t(copied ? 'workspace.copiedMarkdown' : 'workspace.copyMarkdown')
  return (
    <article
      data-peer-id={m.id}
      className={cn(
        'group/peer relative rounded-xl border border-border/60 bg-card p-3 transition-colors',
        highlighted && 'bg-brand-soft ring-2 ring-brand'
      )}
    >
      <div className="mb-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <span>#{seq}</span>
        {party(m.fromAgentId)}→{party(m.toAgentId)}
        <time className="ml-auto shrink-0 tabular-nums">
          {new Date(m.createdAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          })}
        </time>
      </div>
      {m.deliveryStatus !== 'dispatched' && (
        <span className="mb-1 inline-block rounded-full bg-muted px-2 text-[11px] text-muted-foreground">
          {t('discussion.' + m.deliveryStatus)}
        </span>
      )}
      <div className="absolute top-1 right-1 flex rounded-lg border border-border bg-popover opacity-0 shadow-xs focus-within:opacity-100 group-hover/peer:opacity-100">
        {draftKey && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setComposerQuote(draftKey, buildDiscussionQuote(discussion, m, agents))}
          >
            <Quote />
            {t('discussion.quote')}
          </Button>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          title={copy}
          aria-label={copy}
          onClick={() =>
            void navigator.clipboard
              .writeText(m.content)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </div>
      <DiscussionMarkdownBody message={m} projectId={projectId} agents={agents} />
    </article>
  )
})
