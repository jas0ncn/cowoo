import { useEffect, useState } from 'react'
import { CalendarCheck2, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { daemonFetch } from '@/lib/daemon-client'
import { postPlan, refreshWooPlans, usePlans } from './plan-client'
import { PlanCard } from './PlanCard'
import { PlanEditor } from './PlanEditor'

export function PlanPanel() {
  const { t, i18n } = useTranslation()
  const [creating, setCreating] = useState(false)
  const [review, setReview] = useState<number | null>(null)
  const { items, closed, failed, unread, nextOffset } = usePlans()
  const daemon = useWorkspaceStore((s) => s.daemon)
  useEffect(() => {
    void refreshWooPlans()
    if (!daemon) return
    const controller = new AbortController()
    void daemonFetch<{ lastSuccessAt: number | null }>(daemon, '/api/woo/patrol', {
      signal: controller.signal
    })
      .then((status) => setReview(status.lastSuccessAt))
      .catch(() => undefined)
    return () => controller.abort()
  }, [daemon])
  useEffect(() => {
    if (unread.length) void postPlan('read', unread).catch(() => undefined)
  }, [unread])
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-auto p-3">
      {creating ? (
        <PlanEditor close={() => setCreating(false)} />
      ) : (
        <Button size="sm" variant="outline" className="w-full" onClick={() => setCreating(true)}>
          <Plus />
          {t('wooPlan.new', 'Add item')}
        </Button>
      )}
      {failed ? (
        <Button variant="ghost" onClick={() => void refreshWooPlans()}>
          {t('woo.retry', 'Retry')}
        </Button>
      ) : (
        !items.length &&
        !creating && (
          <div className="space-y-2 px-3 py-6 text-center text-xs leading-relaxed text-muted-foreground">
            <CalendarCheck2 className="mx-auto size-6 text-brand-text" />
            <p>{t('wooPlan.empty', 'Tell Woo what to track, or add a reminder here.')}</p>
          </div>
        )
      )}
      {(
        [
          ['reminder', t('wooPlan.reminder', 'Reminder')],
          ['follow_up', t('wooPlan.follow', 'Follow-up')],
          ['briefing', t('wooPlan.briefing', 'Briefing')]
        ] as const
      ).map(([kind, title]) => {
        const group = items.filter((item) => item.kind === kind)
        if (!group.length) return null
        return (
          <section key={kind} className="space-y-2">
            <h3 className="px-1 text-xs font-medium text-muted-foreground">
              {title} · {group.length}
            </h3>
            {group.map((item) => (
              <PlanCard key={item.id} item={item} />
            ))}
          </section>
        )
      })}
      {nextOffset !== null && (
        <Button variant="ghost" size="sm" onClick={() => void refreshWooPlans(true)}>
          {t('wooPlan.more', 'Load more')}
        </Button>
      )}
      {!!closed.length && (
        <details className="space-y-2">
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {t('wooPlan.closed', 'Recently closed')}
          </summary>
          {closed.map((item) => (
            <PlanCard key={item.id} item={item} />
          ))}
        </details>
      )}
      {review && (
        <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">
          {t('wooPlan.review', 'Last review')} · {new Date(review).toLocaleString(i18n.language)}
        </p>
      )}
    </div>
  )
}
