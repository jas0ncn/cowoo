import { useMemo } from 'react'
import { useEngineQuotaStore } from '@/state/engine-quota-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { EngineQuotaPopover } from './EngineQuotaPopover'
import { useResetCountdown } from './use-reset-countdown'

export function AppStatusBar() {
  const bootstrapped = useWorkspaceStore((s) => s.bootstrapped)
  const quotas = useEngineQuotaStore((s) => s.quotas)
  const visibleQuotas = useMemo(
    () => quotas.filter((q) => q.session !== null || q.weekly !== null || q.buckets.length > 0),
    [quotas]
  )
  const resetTimestamps = useMemo(
    () =>
      visibleQuotas.flatMap((q) => [
        q.session?.resetsAt,
        q.weekly?.resetsAt,
        ...q.buckets.map((b) => b.resetsAt)
      ]),
    [visibleQuotas]
  )
  const now = useResetCountdown(resetTimestamps)

  if (!bootstrapped || visibleQuotas.length === 0) {
    return null
  }

  return (
    <footer className="flex h-6 min-h-[24px] shrink-0 items-center justify-between border-t border-border/80 bg-sidebar/80 px-2 text-[11px] whitespace-nowrap select-none dark:bg-background">
      <div className="flex min-w-0 items-center gap-2 overflow-hidden">
        <EngineQuotaPopover quotas={visibleQuotas} now={now} />
      </div>
      <div className="shrink-0" />
    </footer>
  )
}
