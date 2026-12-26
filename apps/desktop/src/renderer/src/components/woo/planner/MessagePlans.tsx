import type { WooPlan } from '@cowoo/shared'
import { Bell, Clock3 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { planAction, refreshWooPlans } from './plan-client'
import { PlanCard } from './PlanCard'
import { usePlans } from './plan-client'
export function useDeliveredReminder(messageId: string | null) {
  return usePlans((state) => {
    if (!messageId) return undefined
    const entry = state.cards.find((c) => c.messageId === messageId && c.delivered)
    if (!entry) return undefined
    const item =
      state.items.find((x) => x.id === entry.planId) ??
      state.closed.find((x) => x.id === entry.planId)
    return item?.kind === 'reminder' ? item : undefined
  })
}
function DeliveredReminder({
  item,
  content,
  messageId
}: {
  item: WooPlan
  content: string
  messageId: string
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [title, stamp, ...detail] = content.split('\n\n')
  const label = title?.replace(/^🔔 /, '')
  async function snooze() {
    setPending(true)
    try {
      await planAction(item, 'snooze', { until: Date.now() + 3600000 })
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
      void refreshWooPlans()
    }
  }
  return (
    <section
      className="w-80 max-w-full rounded-2xl border border-border bg-background p-3 shadow-xs"
      data-quote-source={messageId}
    >
      <div className="flex items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-amber-400/15 text-amber-600 dark:text-amber-300">
          <Bell className="size-4" />
        </span>
        <div className="min-w-0 select-text [overflow-wrap:anywhere]">
          <p className="text-sm font-medium">{t('wooExperience.alert', { title: label })}</p>
          <p className="text-xs text-muted-foreground">{stamp}</p>
        </div>
      </div>
      {detail.length > 0 && detail.join('\n\n').trim() !== label && (
        <p className="mt-2 whitespace-pre-wrap break-words text-sm">{detail.join('\n\n')}</p>
      )}
      {item.status === 'completed' && !item.recurrence && (
        <Button
          variant="outline"
          size="sm"
          className="mt-3 w-full"
          disabled={pending}
          onClick={() => void snooze()}
        >
          <Clock3 className="size-3.5" />
          {t('wooPlan.later', 'In 1 hour')}
        </Button>
      )}
      {item.snoozedUntil && (
        <p className="mt-2 text-xs text-brand-text">
          {t('wooPlan.reminder', 'Reminder')} · {new Date(item.snoozedUntil).toLocaleString()}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {t('wooPlan.error', 'Could not update. Check the latest details and retry.')}
        </p>
      )}
    </section>
  )
}
export function MessagePlans({
  messageId,
  reminder,
  content
}: {
  messageId: string
  reminder?: WooPlan
  content: string
}) {
  const { items, cards, closed } = usePlans()
  if (reminder) return <DeliveredReminder item={reminder} content={content} messageId={messageId} />
  const matches = cards.filter((c) => c.messageId === messageId && !c.delivered)
  if (!matches.length) return null
  return (
    <>
      {matches.map((c) => {
        const item = items.find((x) => x.id === c.planId) ?? closed.find((x) => x.id === c.planId)
        return item ? <PlanCard inline key={item.id} item={item} /> : null
      })}
    </>
  )
}
