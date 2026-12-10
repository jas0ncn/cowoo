import {
  engineDisplayName,
  type EngineQuotaBucket,
  type EngineQuotaSnapshot,
  type EngineQuotaWindow
} from '@cowoo/shared'
import { AlertCircle, Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/class-names'
import { useEngineQuotaStore, type QuotaDisplayMode } from '@/state/engine-quota-store'
import {
  displayQuotaPercent,
  formatRemainingDuration,
  formatResetClockTime,
  quotaBarClass,
  quotaHealthTone,
  quotaTextClass
} from './quota-format'

function QuotaWindowRow({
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
  const { t, i18n } = useTranslation()
  const tone = quotaHealthTone(window.usedPercent)
  const percent = displayQuotaPercent(window.usedPercent, displayMode)
  const remaining = window.resetsAt !== null ? formatRemainingDuration(window.resetsAt, now) : null
  const resetTime =
    window.resetsAt !== null ? formatResetClockTime(window.resetsAt, i18n.language) : null
  const percentLabel =
    displayMode === 'remaining'
      ? t('statusBar.percentRemaining', { percent })
      : t('statusBar.percentUsed', { percent })

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className={cn('font-medium tabular-nums', quotaTextClass(tone))}>{percentLabel}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full transition-all duration-300', quotaBarClass(tone))}
          style={{ width: `${percent}%` }}
        />
      </div>
      {remaining ? (
        <div className="text-[10px] text-muted-foreground tabular-nums">
          {t('statusBar.resetsIn', { duration: remaining })}
          {resetTime ? ` · ${resetTime}` : ''}
        </div>
      ) : null}
    </div>
  )
}

function QuotaBucketRow({
  bucket,
  now,
  displayMode
}: {
  bucket: EngineQuotaBucket
  now: number
  displayMode: QuotaDisplayMode
}) {
  const tone = quotaHealthTone(bucket.usedPercent)
  const percent = displayQuotaPercent(bucket.usedPercent, displayMode)
  const remaining = bucket.resetsAt !== null ? formatRemainingDuration(bucket.resetsAt, now) : null

  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={bucket.label}>
        {bucket.label}
      </span>
      <div className="h-1 w-14 shrink-0 overflow-hidden rounded-full bg-muted">
        <div
          className={cn('h-full rounded-full', quotaBarClass(tone))}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span
        className={cn('w-8 shrink-0 text-right font-medium tabular-nums', quotaTextClass(tone))}
      >
        {percent}%
      </span>
      {remaining ? (
        <span className="w-10 shrink-0 text-right text-[10px] text-muted-foreground/80 tabular-nums">
          {remaining}
        </span>
      ) : null}
    </div>
  )
}

export function EngineQuotaCard({
  quota,
  now,
  children
}: {
  quota: EngineQuotaSnapshot
  now: number
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const displayMode = useEngineQuotaStore((s) => s.displayMode)
  const name = t(`engineNames.${quota.engine}`, { defaultValue: engineDisplayName(quota.engine) })
  const monthly = quota.buckets.find((b) => b.id === 'monthly') ?? null
  const poolBuckets = quota.buckets.filter((b) => b.id !== 'monthly')
  const hasWindows = quota.session !== null || quota.weekly !== null || monthly !== null
  const statusMessage =
    quota.errorCode !== null
      ? t(`statusBar.error_${quota.errorCode}`, {
          defaultValue: quota.errorMessage ?? t('statusBar.error_unknown')
        })
      : quota.errorMessage

  return (
    <div className="space-y-2.5 rounded-lg border border-border/70 bg-card/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <EngineIcon engine={quota.engine} className="size-4 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-medium text-foreground">{name}</span>
              {quota.planLabel ? <Badge variant="neutral">{quota.planLabel}</Badge> : null}
            </div>
            {quota.accountLabel ? (
              <p className="truncate text-[10px] text-muted-foreground" title={quota.accountLabel}>
                {quota.accountLabel}
              </p>
            ) : null}
          </div>
        </div>
        {quota.status === 'fetching' ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : null}
      </div>

      {hasWindows ? (
        <div className="space-y-2">
          {quota.session ? (
            <QuotaWindowRow
              label={t('statusBar.window5hLabel')}
              window={quota.session}
              now={now}
              displayMode={displayMode}
            />
          ) : null}
          {quota.weekly ? (
            <QuotaWindowRow
              label={t('statusBar.windowWeeklyLabel')}
              window={quota.weekly}
              now={now}
              displayMode={displayMode}
            />
          ) : null}
          {monthly ? (
            <QuotaWindowRow
              label={t('statusBar.windowMonthlyLabel')}
              window={monthly}
              now={now}
              displayMode={displayMode}
            />
          ) : null}
        </div>
      ) : null}

      {poolBuckets.length > 0 ? (
        <div className="space-y-1.5 border-t border-border/50 pt-2">
          <div className="text-[10px] font-medium text-muted-foreground">
            {t('statusBar.modelPools')}
          </div>
          {poolBuckets.map((bucket) => (
            <QuotaBucketRow key={bucket.id} bucket={bucket} now={now} displayMode={displayMode} />
          ))}
        </div>
      ) : null}

      {statusMessage && (quota.status === 'error' || quota.status === 'unavailable') ? (
        <div className="flex items-start gap-1.5 rounded-md bg-muted/60 px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
          <AlertCircle aria-hidden="true" className="h-[1lh] w-3.5 shrink-0 text-amber-500" />
          <span>{statusMessage}</span>
        </div>
      ) : null}
      {children}
    </div>
  )
}
