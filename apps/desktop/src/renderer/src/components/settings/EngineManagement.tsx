import type {
  EngineCliSettings,
  EngineOperation,
  EngineOperationKind,
  EngineProbeStatus,
  UpdateEngineCliSettingsInput
} from '@cowoo/shared'
import { LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useEngineOperationsStore } from '@/state/engine-operations-store'
import { EngineOperationButton } from './EngineOperationButton'
import { EngineUpdateBadge } from './EngineVersionStatus'

interface EngineManagementProps {
  readonly name: string
  readonly probe: EngineProbeStatus
  readonly settings: EngineCliSettings
  readonly latestVersion?: string
  onUpdate(patch: UpdateEngineCliSettingsInput): Promise<void>
}

function EngineOperationStatus({
  operation,
  pending,
  requestFailure
}: {
  readonly operation?: EngineOperation
  readonly pending?: EngineOperationKind
  readonly requestFailure?: EngineOperationKind
}) {
  const { t } = useTranslation()
  const running = pending ?? (operation?.status === 'running' ? operation.kind : undefined)
  if (running) {
    const message =
      running === 'install'
        ? t('settings.engineInstalling', 'Installing…')
        : running === 'update'
          ? t('engineManagement.updating', 'Updating…')
          : t('engineManagement.uninstalling', 'Uninstalling…')
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        {message}
      </p>
    )
  }

  if (requestFailure || operation?.status === 'failed') {
    const messages = {
      'engine-in-use': t(
        'engineManagement.inUse',
        'Finish tasks using this engine before uninstalling it.'
      ),
      'download-failed': t(
        'engineManagement.downloadFailed',
        'Could not download the engine. Try again.'
      ),
      'operation-failed': t(
        'engineManagement.operationFailed',
        'The engine operation failed. Try again.'
      ),
      'not-installed': t(
        'engineManagement.notInstalled',
        'Cowoo does not have a managed version of this engine.'
      ),
      'already-installed': t(
        'engineManagement.alreadyInstalled',
        'Cowoo already manages a version of this engine.'
      )
    }
    return (
      <p role="alert" className="text-xs text-destructive">
        {requestFailure
          ? t('engineManagement.requestFailed', 'Could not start the engine operation. Try again.')
          : messages[operation?.error ?? 'operation-failed']}
      </p>
    )
  }

  if (operation?.status !== 'succeeded') return null
  return (
    <p role="status" className="text-xs text-status-ready">
      {operation.kind === 'install'
        ? t('engineManagement.installed', 'Managed version installed.')
        : operation.kind === 'update'
          ? t('engineManagement.updated', 'Managed version updated.')
          : t('engineManagement.uninstalled', 'Managed version uninstalled.')}
    </p>
  )
}

export function EngineManagement({
  name,
  probe,
  settings,
  latestVersion,
  onUpdate
}: EngineManagementProps) {
  const { t } = useTranslation()
  const engine = probe.engine
  const operation = useEngineOperationsStore((s) => s.operations[engine])
  const pending = useEngineOperationsStore((s) => s.pending[engine])
  const requestFailure = useEngineOperationsStore((s) => s.requestFailures[engine])
  const [saving, setSaving] = useState(false)
  const [selectionFailed, setSelectionFailed] = useState(false)
  const managed = settings.managedInstallation
  const hasOverride = Boolean(settings.executableOverride.trim())
  const busy = saving || Boolean(pending) || operation?.status === 'running'
  if (!probe.installable && !managed && !operation && !pending && !requestFailure) return null

  async function selectSource(preferredSource: string) {
    if (preferredSource !== 'external' && preferredSource !== 'managed') return
    setSaving(true)
    setSelectionFailed(false)
    try {
      await onUpdate({ preferredSource })
    } catch {
      setSelectionFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
      {managed ? (
        <>
          {hasOverride ? (
            <>
              <p className="text-xs text-muted-foreground">
                {t('engineManagement.managedVersion', 'Cowoo managed ({{version}})', {
                  version: managed.version
                })}
              </p>
              <p className="basis-full text-xs text-muted-foreground">
                {t(
                  'engineManagement.overrideSelection',
                  'Your executable override takes priority. Clear it to choose a different version.'
                )}
              </p>
            </>
          ) : (
            <Select
              disabled={busy}
              value={settings.preferredSource ?? 'external'}
              onValueChange={(value) => void selectSource(value)}
            >
              <SelectTrigger
                aria-label={t('engineManagement.engineSource', 'Engine version for new tasks')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="external">
                  {t('engineManagement.externalVersion', 'Detect external CLI')}
                </SelectItem>
                <SelectItem value="managed">
                  {t('engineManagement.managedVersion', 'Cowoo managed ({{version}})', {
                    version: managed.version
                  })}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
          <EngineOperationButton
            engine={engine}
            name={name}
            kind="update"
            disabled={busy || !probe.installable}
          />
          {latestVersion && <EngineUpdateBadge latestVersion={latestVersion} />}
          <EngineOperationButton engine={engine} name={name} kind="uninstall" disabled={busy} />
        </>
      ) : (
        probe.installable && (
          <EngineOperationButton engine={engine} name={name} kind="install" disabled={busy} />
        )
      )}
      <EngineOperationStatus
        operation={operation}
        pending={pending}
        requestFailure={requestFailure}
      />
      {selectionFailed && (
        <p role="alert" className="text-xs text-destructive">
          {t('engineManagement.selectionFailed', 'Could not change the engine version. Try again.')}
        </p>
      )}
    </div>
  )
}
