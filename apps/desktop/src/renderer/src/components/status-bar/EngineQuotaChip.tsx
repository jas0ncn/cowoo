import type { EngineQuotaSnapshot, EngineQuotaWindow } from '@cowoo/shared'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { cn } from '@/lib/class-names'
import { useEngineQuotaStore, type QuotaDisplayMode } from '@/state/engine-quota-store'
import {
  displayQuotaPercent,
  formatRemainingDuration,
  quotaHealthTone,
  quotaTextClass
} from './quota-format'

function WindowSegment({
  label,
  window,
  now,
  displayMode
}: {
  label: string
  window: EngineQuotaWindow
  now: number
  displayMode: QuotaDisplayMode
}) {
  const { t } = useTranslation()
  const tone = quotaHealthTone(window.usedPercent)
  const percent = displayQuotaPercent(window.usedPercent, displayMode)
  const remaining = window.resetsAt !== null ? formatRemainingDuration(window.resetsAt, now) : null
  const percentLabel =
    displayMode === 'remaining'
      ? t('statusBar.percentRemaining', { percent })
      : t('statusBar.percentUsed', { percent })

  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('font-medium', quotaTextClass(tone))}>{percentLabel}</span>
      {remaining ? (
        <span className="hidden text-muted-foreground/80 sm:inline">({remaining})</span>
      ) : null}
    </span>
  )
}

export function EngineQuotaChip({ quota, now }: { quota: EngineQuotaSnapshot; now: number }) {
  const { t } = useTranslation()
  const displayMode = useEngineQuotaStore((s) => s.displayMode)
  const hasWindows = quota.session !== null || quota.weekly !== null
  const isFetching = quota.status === 'fetching'
  const monthly = quota.buckets.find((b) => b.id === 'monthly') ?? null

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5',
        isFetching && !hasWindows && 'animate-pulse motion-reduce:animate-none'
      )}
    >
      <EngineIcon engine={quota.engine} className="size-3.5 shrink-0" />
      {hasWindows ? (
        <span className="inline-flex items-center gap-1.5">
          {quota.session ? (
            <WindowSegment
              label={t('statusBar.window5h')}
              window={quota.session}
              now={now}
              displayMode={displayMode}
            />
          ) : null}
          {quota.session && quota.weekly ? (
            <span className="text-muted-foreground/50">·</span>
          ) : null}
          {quota.weekly ? (
            <WindowSegment
              label={t('statusBar.windowWeekly')}
              window={quota.weekly}
              now={now}
              displayMode={displayMode}
            />
          ) : null}
          {monthly ? (
            <>
              <span className="text-muted-foreground/50">·</span>
              <WindowSegment
                label={t('statusBar.windowMonthly')}
                window={monthly}
                now={now}
                displayMode={displayMode}
              />
            </>
          ) : null}
          {quota.status === 'error' ? (
            <AlertTriangle className="size-3 shrink-0 text-amber-500" aria-hidden="true" />
          ) : null}
        </span>
      ) : monthly ? (
        <span className="inline-flex items-center gap-1.5">
          <WindowSegment
            label={t('statusBar.windowMonthly')}
            window={monthly}
            now={now}
            displayMode={displayMode}
          />
          {quota.status === 'error' ? (
            <AlertTriangle className="size-3 shrink-0 text-amber-500" aria-hidden="true" />
          ) : null}
        </span>
      ) : quota.status === 'error' ? (
        <AlertTriangle className="size-3 shrink-0 text-amber-500" aria-hidden="true" />
      ) : (
        <span className="text-muted-foreground/70 tabular-nums">--</span>
      )}
    </span>
  )
}
