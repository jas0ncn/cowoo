import { useEffect, useState } from 'react'
import { Bell, Newspaper, Target, Plus, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import { daemonFetch } from '@/lib/daemon-client'
import { postPlan, refreshWooPlans, usePlans } from './plan-client'
import { PlanCard } from './PlanCard'
import { PlanEditor } from './PlanEditor'

import type { WooPlan } from '@cowoo/shared'
import { WooPrivateInquiries } from '../WooPrivateInquiries'

export function PlanPanel({ active }: { active: boolean }) {
  const { t, i18n } = useTranslation()
  const [creating, setCreating] = useState<WooPlan['kind'] | 'new'>()
  const [review, setReview] = useState<number | null>(null)
  const { items, closed, failed, unread, nextOffset } = usePlans()
  const daemon = useWorkspaceStore((s) => s.daemon)
  useEffect(() => {
    if (!active) return
    void refreshWooPlans()
    if (!daemon) return
    const controller = new AbortController()
    void daemonFetch<{ lastSuccessAt: number | null }>(daemon, '/api/woo/patrol', {
      signal: controller.signal
    })
      .then((status) => setReview(status.lastSuccessAt))
      .catch(() => undefined)
    return () => controller.abort()
  }, [daemon, active])
  useEffect(() => {
    if (active && unread.length) void postPlan('read', unread).catch(() => undefined)
  }, [active, unread])
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-auto p-3">
      {creating ? (
        <PlanEditor
          initialKind={creating === 'new' ? undefined : creating}
          close={() => setCreating(undefined)}
        />
      ) : items.length || failed ? (
        <Button variant="outline" size="sm" onClick={() => setCreating('new')}>
          <Plus />
          {t('wooPlan.new')}
        </Button>
      ) : (
        <div className="space-y-2">
          <p className="px-1 py-2 text-sm leading-relaxed">{t('wooPlan.empty')}</p>
          {(
            [
              ['reminder', Bell, 'reminder'],
              ['follow_up', Target, 'follow'],
              ['briefing', Newspaper, 'briefing']
            ] as const
          ).map(([kind, Icon, label]) => (
            <Button
              key={kind}
              variant="ghost"
              onClick={() => setCreating(kind)}
              className="h-auto w-full justify-start gap-3 whitespace-normal rounded-lg bg-muted/50 p-3 text-left text-foreground"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background text-brand-text shadow-xs">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                {t('wooPlan.' + label)}
                <span className="mt-0.5 block text-xs font-normal leading-relaxed text-muted-foreground">
                  {t('wooHints.' + kind)}
                </span>
              </span>
              <ChevronRight className="size-3.5 text-muted-foreground" />
            </Button>
          ))}
        </div>
      )}
      {failed && (
        <Button variant="ghost" onClick={() => void refreshWooPlans()}>
          {t('woo.retry')}
        </Button>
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
      {active && <WooPrivateInquiries />}
      {review && (
        <p className="border-t border-border pt-3 text-[11px] text-muted-foreground">
          {t('wooPlan.review', 'Last review')} · {new Date(review).toLocaleString(i18n.language)}
        </p>
      )}
    </div>
  )
}
