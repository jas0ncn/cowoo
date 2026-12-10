import { isQuotaSupportedEngine, type EngineKind, type EngineQuotaSnapshot } from '@cowoo/shared'
import { RefreshCw } from 'lucide-react'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useResetCountdown } from '@/components/status-bar/use-reset-countdown'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useEngineQuotaStore, type QuotaDisplayMode } from '@/state/engine-quota-store'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentEngineAccountCard } from './AgentEngineAccountCard'
import { SettingsGroup, SettingsRow, SettingsSection } from './SettingsGroup'

const DISPLAY_MODES: readonly QuotaDisplayMode[] = ['remaining', 'used']

export function AgentAccountsSettingsSection() {
  const { t } = useTranslation()
  const engines = useEngineSettingsStore((s) => s.engines)
  const engineSettings = useEngineSettingsStore((s) => s.engineSettings)
  const quotas = useEngineQuotaStore((s) => s.quotas)
  const refreshing = useEngineQuotaStore((s) => s.refreshing)
  const displayMode = useEngineQuotaStore((s) => s.displayMode)
  const setDisplayMode = useEngineQuotaStore((s) => s.setDisplayMode)
  const refreshQuotas = useEngineQuotaStore((s) => s.refreshQuotas)

  const detectedQuotas = useMemo(() => {
    const quotaMap = new Map(quotas.map((q) => [q.engine, q]))
    const available = engines.filter((probe) => {
      if (!isQuotaSupportedEngine(probe.engine)) return false
      if (probe.available) return true
      const existing = quotaMap.get(probe.engine)
      return Boolean(
        existing &&
        (existing.session !== null || existing.weekly !== null || existing.buckets.length > 0)
      )
    })
    if (available.length === 0) return quotas
    return available.map<EngineQuotaSnapshot>((probe) => {
      const existing = quotaMap.get(probe.engine as EngineQuotaSnapshot['engine'])
      return (
        existing ?? {
          engine: probe.engine as EngineQuotaSnapshot['engine'],
          status: 'idle',
          session: null,
          weekly: null,
          buckets: [],
          accountLabel: null,
          planLabel: null,
          errorCode: null,
          errorMessage: null,
          updatedAt: null,
          retryAt: null
        }
      )
    })
  }, [engines, quotas])

  const quotaByEngine = new Map<EngineKind, EngineQuotaSnapshot>(
    detectedQuotas.map((quota) => [quota.engine, quota])
  )
  const authenticationByEngine = new Map(
    engines
      .filter(
        (probe) =>
          probe.available &&
          (probe.supportsSignIn ||
            probe.supportsSignOut ||
            (probe.engine === 'antigravity' && probe.executablePath))
      )
      .map((probe) => [probe.engine, probe] as const)
  )
  const accountEngines = Array.from(
    new Set([...quotaByEngine.keys(), ...authenticationByEngine.keys()])
  )

  const resetTimestamps = useMemo(
    () =>
      detectedQuotas.flatMap((q) => [
        q.session?.resetsAt,
        q.weekly?.resetsAt,
        ...q.buckets.map((b) => b.resetsAt)
      ]),
    [detectedQuotas]
  )
  const now = useResetCountdown(resetTimestamps)

  const handleRefresh = useCallback(() => {
    const daemon = useWorkspaceStore.getState().daemon
    if (daemon) {
      void refreshQuotas(daemon)
    }
  }, [refreshQuotas])

  const anyFetching = refreshing || detectedQuotas.some((q) => q.status === 'fetching')

  return (
    <SettingsSection
      title={t('settings.agentAccountsNav')}
      headerAction={
        <Button variant="secondary" size="sm" disabled={anyFetching} onClick={handleRefresh}>
          <RefreshCw className={cn('size-3.5', anyFetching && 'animate-spin')} />
          <span>{t('settings.refreshEngineQuotas', 'Refresh usage')}</span>
        </Button>
      }
    >
      <SettingsGroup title={t('settings.quotaDisplayGroup')}>
        <SettingsRow
          label={t('settings.quotaDisplayLabel')}
          description={t('settings.quotaDisplayDescription')}
          control={
            <div
              className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
              role="group"
              aria-label={t('settings.quotaDisplayLabel')}
            >
              {DISPLAY_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={displayMode === mode}
                  onClick={() => setDisplayMode(mode)}
                  className={cn(
                    'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                    displayMode === mode
                      ? 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {mode === 'remaining'
                    ? t('settings.quotaDisplayRemaining')
                    : t('settings.quotaDisplayUsed')}
                </button>
              ))}
            </div>
          }
        />
      </SettingsGroup>

      <section className="space-y-2.5">
        <div className="px-0.5">
          <h3 className="text-[15px] font-semibold leading-tight text-foreground">
            {t('settings.detectedEngineAccounts')}
          </h3>
        </div>
        {accountEngines.length === 0 ? (
          <div className="rounded-xl border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
            {t('settings.noDetectedEngineAccounts')}
          </div>
        ) : (
          <div className="space-y-3">
            {accountEngines.map((engine) => (
              <AgentEngineAccountCard
                key={engine}
                engine={engine}
                probe={authenticationByEngine.get(engine)}
                settings={engineSettings[engine]}
                quota={quotaByEngine.get(engine)}
                now={now}
              />
            ))}
          </div>
        )}
      </section>
    </SettingsSection>
  )
}
