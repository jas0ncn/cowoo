import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PlanCard } from './PlanCard'
import { refreshWooPlans, usePlans } from './plan-client'

export function WooToday({ showAll }: { showAll: () => void }) {
  const { t, i18n } = useTranslation()
  const { today, failed } = usePlans()
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void refreshWooPlans()
    }
    refresh()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const now = new Date()
  const end = new Date(now)
  end.setHours(24, 0, 0, 0)
  const groups = [
    ['overdue', today?.items.filter((x) => x.dueAt !== null && x.dueAt < now.getTime())],
    [
      'dueToday',
      today?.items.filter(
        (x) => x.dueAt !== null && x.dueAt >= now.getTime() && x.dueAt < end.getTime()
      )
    ],
    ['checking', today?.items.filter((x) => x.dueAt === null || x.dueAt >= end.getTime())]
  ] as const
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-auto p-3">
      <div className="flex items-center gap-2 px-1 pt-1 text-sm font-medium">
        <Sun className="size-4 text-amber-500" />
        {now.toLocaleDateString(i18n.language, { weekday: 'long', month: 'long', day: 'numeric' })}
      </div>
      {failed ? (
        <Button variant="ghost" onClick={() => void refreshWooPlans()}>
          {t('woo.retry')}
        </Button>
      ) : today && !today.items.length ? (
        <p className="px-1 text-sm text-muted-foreground">{t('wooPlan.clearToday')}</p>
      ) : (
        groups.map(([key, items]) =>
          items?.length ? (
            <section key={key} className="space-y-2">
              <h3 className="px-1 text-xs font-medium text-muted-foreground">
                {t('wooPlan.' + key)} · {items.length}
              </h3>
              {items.map((item) => (
                <PlanCard key={item.id} item={item} today />
              ))}
            </section>
          ) : null
        )
      )}
      <Button variant="ghost" size="sm" className="w-full text-brand-text" onClick={showAll}>
        {t('wooPlan.allPlans')} <ArrowRight />
      </Button>
    </div>
  )
}
