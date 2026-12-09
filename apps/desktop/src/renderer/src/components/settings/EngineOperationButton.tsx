import type { EngineInstallPreview, EngineKind, EngineOperationKind } from '@cowoo/shared'
import { useEffect, useState } from 'react'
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
import {
  fetchEngineInstallPreview,
  useEngineOperationsStore
} from '@/state/engine-operations-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { EngineInstallDetails } from './EngineInstallDetails'

interface EngineOperationButtonProps {
  readonly engine: EngineKind
  readonly name: string
  readonly kind: EngineOperationKind
  readonly disabled: boolean
}

export function EngineOperationButton({
  engine,
  name,
  kind,
  disabled
}: EngineOperationButtonProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const start = useEngineOperationsStore((s) => s.start)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<EngineInstallPreview | null>(null)
  const [previewFailed, setPreviewFailed] = useState(false)
  const installing = kind === 'install'

  useEffect(() => {
    if (!daemon || !open || !installing) return
    const controller = new AbortController()
    void fetchEngineInstallPreview(daemon, engine, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPreview(result)
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreviewFailed(true)
      })
    return () => controller.abort()
  }, [daemon, engine, installing, open])

  function setDialogOpen(next: boolean) {
    setPreview(null)
    setPreviewFailed(false)
    setOpen(next)
  }

  const action =
    kind === 'install'
      ? t('settings.installEngine', 'Install')
      : kind === 'update'
        ? t('engineManagement.update', 'Update')
        : t('engineManagement.uninstall', 'Uninstall')
  const title =
    kind === 'install'
      ? t('engineManagement.installTitle', 'Install {{name}}?', { name })
      : kind === 'update'
        ? t('engineManagement.updateTitle', 'Update {{name}}?', { name })
        : t('engineManagement.uninstallTitle', 'Uninstall {{name}}?', { name })
  const description =
    kind === 'install'
      ? t(
          'engineManagement.installDescription',
          'You can return to the workspace while Cowoo installs this engine.'
        )
      : kind === 'update'
        ? t(
            'engineManagement.updateDescription',
            'Cowoo downloads and verifies the new managed version in the background. Running tasks keep their current version.'
          )
        : t(
            'engineManagement.uninstallDescription',
            'This removes the version installed by Cowoo. Your external installations and provider sign-in are kept.'
          )

  return (
    <Dialog open={open} onOpenChange={setDialogOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="secondary" disabled={disabled || !daemon}>
          {action}
        </Button>
      </DialogTrigger>
      <DialogContent showClose={false}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {installing &&
          (preview ? (
            <EngineInstallDetails preview={preview} />
          ) : previewFailed ? (
            <p role="alert" className="text-xs text-destructive">
              {t('engineManagement.previewFailed', 'Installation details could not be loaded.')}
            </p>
          ) : (
            <p role="status" className="text-xs text-muted-foreground">
              {t('engineManagement.previewLoading', 'Loading installation details…')}
            </p>
          ))}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">{t('common.cancel', 'Cancel')}</Button>
          </DialogClose>
          <Button
            type="button"
            variant={kind === 'uninstall' ? 'destructive' : 'default'}
            disabled={disabled || !daemon || (installing && !preview)}
            onClick={() => {
              if (!daemon || (installing && !preview)) return
              setDialogOpen(false)
              void start(daemon, engine, kind)
            }}
          >
            {action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
