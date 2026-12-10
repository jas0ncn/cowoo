import type { EngineCliSettings, EngineProbeStatus } from '@cowoo/shared'
import { Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { EngineOperationButton } from './EngineOperationButton'
import { EngineModelsDialog } from './EngineModelsDialog'

export function EngineCliActions({
  probe,
  settings,
  label,
  expanded,
  settingsId,
  onToggleSettings,
  onToggleEngine
}: {
  readonly probe: EngineProbeStatus
  readonly settings: EngineCliSettings
  readonly label: string
  readonly expanded: boolean
  readonly settingsId: string
  readonly onToggleSettings: () => void
  readonly onToggleEngine: (enabled: boolean) => void
}) {
  const { t } = useTranslation()
  const canInstall = probe.installable && !probe.available && !settings.managedInstallation
  const configure = t('settings.configureEngine', { name: label })

  return (
    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
      <div className="flex items-center gap-1">
        {canInstall && <EngineOperationButton engine={probe.engine} name={label} kind="install" />}
        <EngineModelsDialog probe={probe} label={label} />
      </div>
      <div className="flex items-center gap-3">
        <Button
          variant="ghost"
          size="icon-sm"
          title={configure}
          aria-label={configure}
          aria-expanded={expanded}
          aria-controls={settingsId}
          onClick={onToggleSettings}
        >
          <Settings className="size-4" />
        </Button>
        <Switch
          disabled={!probe.available}
          checked={probe.available && settings.enabled}
          aria-label={t('settings.toggleEngine', 'Enable {{name}}', { name: label })}
          onCheckedChange={onToggleEngine}
        />
      </div>
    </div>
  )
}
