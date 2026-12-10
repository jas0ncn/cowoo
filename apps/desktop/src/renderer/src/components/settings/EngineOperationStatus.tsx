import type { EngineKind } from '@cowoo/shared'
import { LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useEngineOperationsStore } from '@/state/engine-operations-store'

export function EngineOperationStatus({ engine }: { readonly engine: EngineKind }) {
  const operation = useEngineOperationsStore((state) => state.operations[engine])
  const pending = useEngineOperationsStore((state) => state.pending[engine])
  const requestFailure = useEngineOperationsStore((state) => state.requestFailures[engine])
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
        'Finish tasks using this engine before updating or uninstalling it.'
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
      'stale-update-target': t(
        'engineManagement.staleUpdateTarget',
        'The selected installation changed. Check the available update again.'
      ),
      'version-unchanged': t(
        'engineManagement.versionUnchanged',
        'The selected executable still reports the previous version.'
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

  return null
}
