import {
  formatEngineVersion,
  type EngineProbeStatus,
  type EngineSelectedVersionUpdate
} from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/class-names'
import { engineVersionLabel } from './engine-cli-metadata'
import { EngineUpdateAction } from './EngineUpdateAction'

export function EngineVersionStatus({
  probe,
  update
}: {
  probe: EngineProbeStatus
  update?: EngineSelectedVersionUpdate
}) {
  const { t } = useTranslation()
  if (!probe.available) {
    return (
      <Badge variant="outline">
        {probe.executablePath
          ? t('workspace.engineVersionCheckFailed', 'Version check failed')
          : t('workspace.notInstalled', 'Not installed')}
      </Badge>
    )
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span
        className={cn(
          'size-1.5 rounded-full',
          probe.compatibilityIssue ? 'bg-status-attention' : 'bg-status-ready'
        )}
      />
      <span className="font-mono" title={probe.version ?? undefined}>
        {(probe.version && engineVersionLabel(formatEngineVersion(probe.engine, probe.version))) ||
          t('workspace.installed')}
      </span>
      {update && <EngineUpdateAction update={update} />}
    </span>
  )
}
