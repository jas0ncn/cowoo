import type { EngineQuotaSnapshot } from '@cowoo/shared'
import { RefreshCw, Settings } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { useEngineQuotaStore } from '@/state/engine-quota-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { EngineQuotaCard } from './EngineQuotaCard'
import { EngineQuotaChip } from './EngineQuotaChip'
import { latestQuotaUpdateAt } from './quota-format'

export function EngineQuotaPopover({
  quotas,
  now
}: {
  quotas: readonly EngineQuotaSnapshot[]
  now: number
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const openSettings = useUiShellStore((s) => s.openSettings)
  const refreshing = useEngineQuotaStore((s) => s.refreshing)
  const refreshQuotas = useEngineQuotaStore((s) => s.refreshQuotas)
  const anyFetching = refreshing || quotas.some((q) => q.status === 'fetching')
  const latestAt = latestQuotaUpdateAt(quotas)
  const updatedMinutesAgo =
    latestAt !== null ? Math.max(0, Math.floor((now - latestAt) / 60_000)) : null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-5 min-w-0 items-center gap-2.5 overflow-hidden rounded px-1.5 text-[11px] transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          aria-label={t('statusBar.usageTitle')}
        >
          {quotas.map((quota, index) => (
            <span key={quota.engine} className="inline-flex items-center gap-2.5">
              {index > 0 ? <span className="h-3 w-px bg-border/80" aria-hidden="true" /> : null}
              <EngineQuotaChip quota={quota} now={now} />
            </span>
          ))}
        </button>
      </PopoverTrigger>

      <PopoverContent
        side="top"
        align="end"
        sideOffset={6}
        className="w-[360px] max-w-[calc(100vw-1rem)] p-3"
      >
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-foreground">{t('statusBar.usageTitle')}</h3>
            {updatedMinutesAgo !== null ? (
              <p className="text-[10px] text-muted-foreground tabular-nums">
                {updatedMinutesAgo === 0
                  ? t('statusBar.updatedJustNow')
                  : t('statusBar.updatedMinutesAgo', { count: updatedMinutesAgo })}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              onClick={() => {
                setOpen(false)
                openSettings('agentAccounts')
              }}
              aria-label={t('settings.agentAccountsNav')}
              title={t('settings.agentAccountsNav')}
            >
              <Settings className="size-3.5" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              disabled={!daemon || anyFetching}
              onClick={() => daemon && void refreshQuotas(daemon)}
              aria-label={t('statusBar.refreshUsage')}
              title={t('statusBar.refreshUsage')}
            >
              <RefreshCw className={cn('size-3.5', anyFetching && 'animate-spin')} />
            </Button>
          </div>
        </div>

        <div className="max-h-[65vh] space-y-2 overflow-y-auto pr-0.5">
          {quotas.map((quota) => (
            <EngineQuotaCard key={quota.engine} quota={quota} now={now} />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
