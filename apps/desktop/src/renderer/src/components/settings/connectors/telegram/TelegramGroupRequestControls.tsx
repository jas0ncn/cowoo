import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { TelegramConfirmDialog } from './TelegramConfirmDialog'
import { TelegramExternalButton } from './TelegramExternalButton'
import { useTelegramRequestExpired } from './use-telegram-request-expired'

export interface TelegramRebindTarget {
  readonly bindingId: string
  readonly expectedRevision: number
  readonly group: string
  readonly fromProject: string
  readonly toProject: string
}

export function TelegramGroupRequestControls({
  selection,
  expiresAt,
  conflict,
  busy,
  onRestart,
  onCancel,
  onRebind
}: {
  readonly selection: {
    readonly url: string
    readonly bindCommand: string
  } | null
  readonly expiresAt: number
  readonly conflict: TelegramRebindTarget | null
  readonly busy: boolean
  onRestart?: () => void
  onCancel(): void
  onRebind(target: TelegramRebindTarget): void
}) {
  const { t } = useTranslation()
  const expired = useTelegramRequestExpired(expiresAt)
  const [confirmRebind, setConfirmRebind] = useState<TelegramRebindTarget | null>(null)
  const [clipboard, setClipboard] = useState<'idle' | 'copied' | 'error'>('idle')
  const rebindLabel = t('telegram.rebind', 'Move group')

  async function copyCommand() {
    if (!selection) return
    try {
      await navigator.clipboard.writeText(selection.bindCommand)
      setClipboard('copied')
    } catch {
      setClipboard('error')
    }
  }

  return (
    <div className="space-y-2 py-3">
      {expired ? (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {t('telegram.requestExpired', 'This link expired. Create a new link.')}
          </p>
          <Button type="button" size="xs" disabled={busy || !onRestart} onClick={onRestart}>
            {t('telegram.newLink', 'Create new link')}
          </Button>
        </>
      ) : conflict ? (
        <>
          <p role="status" className="text-xs text-status-attention">
            {t('telegram.bindingConflict', 'This group is linked to {{project}}.', {
              project: conflict.fromProject
            })}
          </p>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busy}
            onClick={() => setConfirmRebind(conflict)}
          >
            {rebindLabel}
          </Button>
          {confirmRebind && (
            <TelegramConfirmDialog
              title={rebindLabel}
              description={t(
                'telegram.rebindDescription',
                'Move {{group}} from {{fromProject}} to {{toProject}}? Existing Cowoo threads stay in the original project.',
                {
                  group: confirmRebind.group,
                  fromProject: confirmRebind.fromProject,
                  toProject: confirmRebind.toProject
                }
              )}
              busy={busy}
              onClose={() => setConfirmRebind(null)}
              onConfirm={() => {
                setConfirmRebind(null)
                onRebind(confirmRebind)
              }}
            />
          )}
        </>
      ) : selection ? (
        <>
          <p role="status" className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'telegram.waitingForGroup',
              'Choose a group in Telegram using your paired account. Cowoo will link it once Telegram confirms the selection.'
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <TelegramExternalButton
              url={selection.url}
              label={t('telegram.chooseGroup', 'Choose group in Telegram')}
              primary
            />
            <Button type="button" variant="outline" size="xs" onClick={() => void copyCommand()}>
              {clipboard === 'copied'
                ? t('common.copied', 'Copied')
                : t('telegram.copyBindCommand', 'Copy group command')}
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'telegram.bindCommandHint',
              'If the bot is already in the group, send this command there instead.'
            )}
          </p>
          <code className="block text-xs break-all text-muted-foreground select-text">
            {selection.bindCommand}
          </code>
          {clipboard === 'error' && (
            <p role="alert" className="text-xs text-destructive">
              {t('telegram.copyFailed', 'Copy failed. Select the command and copy it.')}
            </p>
          )}
        </>
      ) : (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'telegram.linkUnavailable',
            'This link is no longer available. Cancel and create a new one.'
          )}
        </p>
      )}
      <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={onCancel}>
        {t('common.cancel', 'Cancel')}
      </Button>
    </div>
  )
}
