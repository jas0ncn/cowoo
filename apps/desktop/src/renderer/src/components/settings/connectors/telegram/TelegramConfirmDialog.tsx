import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

export function TelegramConfirmDialog({
  title,
  description,
  busy,
  disabled = false,
  onClose,
  onConfirm
}: {
  readonly title: string
  readonly description: string
  readonly busy: boolean
  readonly disabled?: boolean
  onClose(): void
  onConfirm(): void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent dismissible={!busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button type="button" disabled={busy || disabled} onClick={onConfirm}>
            {title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
