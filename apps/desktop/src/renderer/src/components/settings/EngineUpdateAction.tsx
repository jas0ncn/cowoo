import type { EngineSelectedVersionUpdate } from '@cowoo/shared'
import { CircleArrowUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { useEngineOperationsStore } from '@/state/engine-operations-store'
import { useWorkspaceStore } from '@/state/workspace-store'

type ManualUpdate = Extract<EngineSelectedVersionUpdate, { action: 'manual' }>
type AutomaticUpdate = Extract<EngineSelectedVersionUpdate, { action: 'update' }>

function EngineManualUpdate({ update }: { readonly update: ManualUpdate }) {
  const { t } = useTranslation()
  const explanations = {
    'unknown-source': t(
      'engineManagement.manualUnknownSource',
      'Use the installer you originally used to update this executable.'
    ),
    'fixed-version': t(
      'engineManagement.manualFixedVersion',
      'Install the new version, then change the executable path in the engine settings.'
    ),
    'source-conflict': t(
      'engineManagement.manualSourceConflict',
      'More than one installer matches this executable. Update it with the installer that owns this path.'
    )
  }
  const guideUrl = update.manualUrl?.startsWith('https://') ? update.manualUrl : undefined

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs" className="rounded-full">
          {t('engineManagement.manualUpdate', 'Manual update')}
        </Button>
      </DialogTrigger>
      <DialogContent showClose={false}>
        <DialogHeader>
          <DialogTitle>
            {t('engineManagement.manualUpdateTitle', 'Update to {{version}} manually', {
              version: `v${update.latestVersion}`
            })}
          </DialogTitle>
          <DialogDescription>{explanations[update.reason]}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">{t('common.close', 'Close')}</Button>
          </DialogClose>
          {guideUrl && (
            <Button onClick={() => void window.cowooDesktop?.openExternalUrl(guideUrl)}>
              {t('engineManagement.openUpdateGuide', 'Open update guide')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EngineAutomaticUpdate({ update }: { readonly update: AutomaticUpdate }) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((state) => state.daemon)
  const start = useEngineOperationsStore((state) => state.start)
  const busy = useEngineOperationsStore(
    (state) =>
      Boolean(state.pending[update.engine]) || state.operations[update.engine]?.status === 'running'
  )

  return (
    <Button
      variant="outline"
      size="xs"
      className="rounded-full border-brand-text/30 bg-brand-soft text-brand-text"
      disabled={!daemon || busy}
      onClick={() => {
        if (daemon) void start(daemon, update.engine, 'update', update.updateTarget)
      }}
    >
      <CircleArrowUp aria-hidden="true" className="size-3.5" />
      {t('settings.engineUpdateAvailable', 'Update to {{version}} available', {
        version: `v${update.latestVersion}`
      })}
    </Button>
  )
}

export function EngineUpdateAction({ update }: { readonly update: EngineSelectedVersionUpdate }) {
  return update.action === 'update' ? (
    <EngineAutomaticUpdate update={update} />
  ) : (
    <EngineManualUpdate update={update} />
  )
}
