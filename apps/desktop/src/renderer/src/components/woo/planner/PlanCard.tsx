import { usePlanLabels } from './plan-labels'
import { WOO_THREAD_ID, type WooPlan, type WooPlanHistory, type WooPlanVerb } from '@cowoo/shared'
import { PlanActions } from './PlanActions'
import { Bell, ChevronDown, Newspaper, Target } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { PlanEditor } from './PlanEditor'
import { historyFor, planAction, refreshWooPlans } from './plan-client'

export function PlanCard({
  item,
  inline = false,
  today = false
}: {
  item: WooPlan
  inline?: boolean
  today?: boolean
}) {
  const { t, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [history, setHistory] = useState<WooPlanHistory>()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)
  const paused = item.status === 'paused'
  const closed = ['completed', 'cancelled'].includes(item.status)
  const Icon = item.kind === 'briefing' ? Newspaper : item.kind === 'reminder' ? Bell : Target
  const midnight = new Date().setHours(24, 0, 0, 0)
  const at =
    today && item.dueAt !== null && item.dueAt < midnight
      ? item.dueAt
      : (item.snoozedUntil ?? item.nextCheckAt ?? item.dueAt)
  const date = (ms: number) =>
    new Date(ms).toLocaleString(i18n.language, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  const labels = usePlanLabels()
  async function run(verb: WooPlanVerb) {
    setFailed(false)
    setPending(true)
    try {
      if (verb === 'history') setHistory(await historyFor(item))
      else {
        await planAction(item, verb, verb === 'snooze' ? { until: Date.now() + 3600000 } : {})
        setHistory(undefined)
      }
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
      void refreshWooPlans()
    }
  }
  if (editing)
    return (
      <div className="min-w-0 rounded-xl border border-border p-3">
        <PlanEditor item={item} close={() => setEditing(false)} />
      </div>
    )
  return (
    <section
      className={cn(
        'min-w-0 rounded-xl border border-border bg-background p-2.5 text-xs',
        inline && 'mt-2 w-80 max-w-full'
      )}
    >
      <button
        className="flex w-full min-w-0 cursor-pointer items-start gap-2 text-left"
        aria-expanded={expanded}
        onClick={() => {
          setExpanded(!expanded)
        }}
      >
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand-text/10 text-brand-text',
            (closed || paused) && 'bg-muted text-muted-foreground'
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block text-[13px] font-medium [overflow-wrap:anywhere]',
              !expanded && 'truncate'
            )}
          >
            {item.title}
          </span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {[
              closed || paused || !at || item.status === 'waiting' ? labels[item.status] : null,
              !closed && at ? date(at) : null,
              !closed && item.recurrence ? labels[item.recurrence] : null
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <ChevronDown
          className={cn(
            'mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-180'
          )}
        />
      </button>
      {today && !expanded && item.lastProgress && (
        <p className="mt-2 line-clamp-2 pl-9 leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          {item.lastProgress}
        </p>
      )}
      {expanded && (
        <div className="mt-2 space-y-2 [overflow-wrap:anywhere]">
          {item.description && (
            <p className="whitespace-pre-wrap text-muted-foreground">{item.description}</p>
          )}
          {item.lastProgress && <p>{item.lastProgress}</p>}
          {item.kind === 'follow_up' && item.dueAt && (
            <p>
              {t('wooPlan.due', 'Due')} · {date(item.dueAt)}
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            {item.sourceMessageId && (
              <Button
                variant="link"
                size="xs"
                onClick={() =>
                  useComposerDiffRefsStore
                    .getState()
                    .jumpToMessage(WOO_THREAD_ID, item.sourceMessageId!)
                }
              >
                {t('wooPlan.source', 'Source')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              disabled={pending}
              onClick={() => (history ? setHistory(undefined) : void run('history'))}
            >
              {t('wooPlan.history', 'History')}
            </Button>
          </div>
          {history && (
            <ol className="max-h-40 space-y-1 overflow-auto text-[11px] text-muted-foreground">
              {history.events.map((e) => (
                <li key={e.revision}>
                  {date(e.at)} · {labels[e.action]}
                  {e.action === 'progress' ? ' · ' + e.detail : ''}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {!closed && (expanded || inline) && (
        <PlanActions paused={paused} pending={pending} run={run} at={at} setEditing={setEditing} />
      )}
      {failed && (
        <p role="alert" className="mt-2 text-destructive">
          {t('wooPlan.error', 'Could not update. Check the latest details and retry.')}
        </p>
      )}
    </section>
  )
}
