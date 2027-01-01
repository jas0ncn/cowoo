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

export function TelegramTaskApprovalDialog({
  requester,
  group,
  topic,
  project,
  agent,
  task,
  canApprove,
  busy,
  disabled,
  error,
  onClose,
  onDecide
}: {
  readonly requester: string
  readonly group: string
  readonly topic: string | null
  readonly project: string
  readonly agent?: string
  readonly task: string
  readonly canApprove: boolean
  readonly busy: boolean
  readonly disabled: boolean
  readonly error?: string | null
  onClose(): void
  onDecide(decision: 'approve' | 'deny'): void
}) {
  const { t } = useTranslation()
  const details = [
    [t('telegram.requester', 'Requested by'), requester],
    [t('telegram.group', 'Telegram group'), group],
    [t('telegram.topic', 'Topic'), topic],
    [t('telegram.project', 'Cowoo project'), project],
    [t('telegram.targetAgent', 'Cowoo agent'), agent]
  ]

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent dismissible={!busy} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('telegram.fullAccess', 'One-time Full access')}</DialogTitle>
          <DialogDescription>
            {t(
              'telegram.fullAccessDescription',
              'Approve one agent turn to run with Full access. It can act without per-tool approval. Later requests and delegated turns keep their own permissions.'
            )}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {details.map(([label, value]) =>
            value ? (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </div>
            ) : null
          )}
        </dl>
        <section className="space-y-1">
          <h3 className="text-sm font-medium">{t('telegram.task', 'Task')}</h3>
          <p className="max-h-44 overflow-y-auto rounded-lg bg-muted p-3 text-sm whitespace-pre-wrap break-words select-text">
            {task}
          </p>
        </section>
        {!canApprove && (
          <p role="status" className="text-sm text-status-attention">
            {t('telegram.approvalUnavailable', 'This request cannot run with Full access.')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy || disabled}
            onClick={() => onDecide('deny')}
          >
            {t('telegram.deny', 'Deny')}
          </Button>
          <Button
            type="button"
            disabled={busy || disabled || !canApprove}
            onClick={() => onDecide('approve')}
          >
            {t('telegram.approveOnce', 'Approve once')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
