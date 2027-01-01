import type { Project, TelegramConnectorOverview, TelegramGroupGrant } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { telegramApi } from '@/lib/telegram-connector-api'
import { SettingsGroup } from '../../SettingsGroup'
import { TelegramConfirmDialog } from './TelegramConfirmDialog'
import { telegramPersonLabel, telegramTopicLabel } from './telegram-copy'
import { useTelegramAction } from './use-telegram-action'

export function TelegramGroupAccessSettings({
  overview,
  projects,
  disabled
}: {
  readonly overview: TelegramConnectorOverview
  readonly projects: readonly Project[]
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const { run, busy, error } = useTelegramAction()
  const [revokeTarget, setRevokeTarget] = useState<TelegramGroupGrant | null>(null)
  const pending = overview.joinRequests.filter((entry) => entry.status === 'pending')
  const revoke = t('telegram.revokeAccess', 'Revoke access')

  function groupLabel(bindingId: string, fallback?: string) {
    const binding = overview.bindings.find((entry) => entry.id === bindingId)
    const project = projects.find((entry) => entry.id === binding?.projectId)
    return [binding?.title ?? fallback ?? bindingId, project?.name].filter(Boolean).join(' · ')
  }

  return (
    <SettingsGroup title={t('telegram.groupAccess', 'Group member access')}>
      {!pending.length && !overview.grants.length && (
        <p className="py-3 text-xs text-muted-foreground">
          {t('telegram.noGroupAccess', 'Group requests and approved members will appear here.')}
        </p>
      )}
      {pending.map((entry) => (
        <div key={entry.id} className="flex flex-wrap justify-between gap-2 py-3">
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-medium break-words">
              {telegramPersonLabel(entry.requester)}
            </div>
            <p className="text-xs text-muted-foreground">
              {[
                groupLabel(entry.bindingId, entry.source.chatTitle ?? entry.source.chatId),
                telegramTopicLabel(t, entry.source)
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy || disabled}
              onClick={() => void run((daemon) => telegramApi.decideJoin(daemon, entry.id, 'deny'))}
            >
              {t('telegram.deny', 'Deny')}
            </Button>
            <Button
              type="button"
              size="xs"
              disabled={busy || disabled}
              onClick={() =>
                void run((daemon) => telegramApi.decideJoin(daemon, entry.id, 'approve'))
              }
            >
              {t('telegram.allowMember', 'Allow access')}
            </Button>
          </div>
        </div>
      ))}
      {overview.grants.map((grant) => (
        <div
          key={`${grant.bindingId}:${grant.user.userId}`}
          className="flex flex-wrap justify-between gap-2 py-3"
        >
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-medium break-words">{telegramPersonLabel(grant.user)}</div>
            <p className="text-xs text-muted-foreground">{groupLabel(grant.bindingId)}</p>
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy || disabled}
            onClick={() => setRevokeTarget(grant)}
          >
            {revoke}
          </Button>
        </div>
      ))}
      {error && (
        <p role="alert" className="py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {revokeTarget && (
        <TelegramConfirmDialog
          title={revoke}
          description={t(
            'telegram.revokeAccessDescription',
            'Revoke access for {{name}} in {{group}}?',
            {
              name: telegramPersonLabel(revokeTarget.user),
              group: groupLabel(revokeTarget.bindingId)
            }
          )}
          busy={busy}
          disabled={disabled}
          onClose={() => setRevokeTarget(null)}
          onConfirm={() => {
            setRevokeTarget(null)
            void run((daemon) =>
              telegramApi.revokeGrant(daemon, revokeTarget.bindingId, revokeTarget.user.userId)
            )
          }}
        />
      )}
    </SettingsGroup>
  )
}
