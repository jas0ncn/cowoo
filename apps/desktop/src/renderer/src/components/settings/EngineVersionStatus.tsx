import type { EngineProbeStatus } from '@cowoo/shared'
import { CircleArrowUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { engineVersionLabel } from './engine-cli-metadata'

export function EngineUpdateBadge({ latestVersion }: { readonly latestVersion: string }) {
  const { t } = useTranslation()
  return (
    <Badge variant="outline" className="border-brand-text/30 bg-brand-soft text-brand-text">
      <CircleArrowUp aria-hidden="true" className="size-3.5" />
      {t('settings.engineUpdateAvailable', { version: `v${latestVersion}` })}
    </Badge>
  )
}

export function EngineVersionStatus({
  probe,
  latestVersion
}: {
  probe: EngineProbeStatus
  latestVersion?: string
}) {
  const { t } = useTranslation()
  if (!probe.available)
    return <Badge variant="outline">{t('workspace.notInstalled', 'Not installed')}</Badge>

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-1.5 rounded-full bg-status-ready" />
      <span className="font-mono" title={probe.version ?? undefined}>
        {engineVersionLabel(probe.version) ?? t('workspace.installed')}
      </span>
      {latestVersion && <EngineUpdateBadge latestVersion={latestVersion} />}
    </span>
  )
}
