import { engineDisplayName } from '@cowoo/shared'
import type {
  EngineCliSettings,
  EngineKind,
  EngineProbeStatus,
  EngineQuotaSnapshot
} from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { EngineQuotaCard } from '@/components/status-bar/EngineQuotaCard'
import { EngineSignIn } from './EngineSignIn'

export function AgentEngineAccountCard({
  engine,
  probe,
  settings,
  quota,
  now
}: {
  readonly engine: EngineKind
  readonly probe?: EngineProbeStatus
  readonly settings?: EngineCliSettings
  readonly quota?: EngineQuotaSnapshot
  readonly now: number
}) {
  const { t } = useTranslation()
  const authentication =
    probe && settings ? <EngineSignIn probe={probe} settings={settings} /> : null
  if (quota) {
    return (
      <EngineQuotaCard quota={quota} now={now}>
        {authentication}
      </EngineQuotaCard>
    )
  }
  if (!authentication) return null
  const name = t(`engineNames.${engine}`, { defaultValue: engineDisplayName(engine) })

  return (
    <div className="space-y-2.5 rounded-lg border border-border/70 bg-card/60 p-3">
      <div className="flex items-center gap-2">
        <EngineIcon engine={engine} className="size-4 shrink-0" />
        <span className="truncate text-xs font-medium text-foreground">{name}</span>
      </div>
      {authentication}
    </div>
  )
}
