import type { Project, TelegramFullAccessRequest } from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { telegramApi } from '@/lib/telegram-connector-api'
import { SettingsGroup } from '../../SettingsGroup'
import { TelegramTaskApprovalDialog } from './TelegramTaskApprovalDialog'
import { telegramIssueText, telegramPersonLabel, telegramTopicLabel } from './telegram-copy'
import { useTelegramAction } from './use-telegram-action'
import { useTelegramRequestExpired } from './use-telegram-request-expired'

function approvalStatus(t: TFunction, status: TelegramFullAccessRequest['status']): string {
  switch (status) {
    case 'approved':
      return t('telegram.approvalGranted', 'Approved for one turn')
    case 'consumed':
      return t('telegram.approvalUsed', 'Used')
    case 'denied':
      return t('telegram.approvalDenied', 'Denied')
    case 'expired':
      return t('telegram.expired', 'Expired')
    case 'invalidated':
      return t('telegram.unavailable', 'Unavailable')
    default:
      return t('telegram.awaitingApproval', 'Awaiting approval')
  }
}

function groupName(entry: TelegramFullAccessRequest): string {
  return entry.source.chatTitle ?? entry.source.chatId
}

export function TelegramFullAccessSettings({
  requests,
  projects,
  disabled
}: {
  readonly requests: readonly TelegramFullAccessRequest[]
  readonly projects: readonly Project[]
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const { busy, error, run } = useTelegramAction()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const pending = requests.filter((entry) => entry.status === 'pending')
  const history = requests
    .filter((entry) => entry.status !== 'pending')
    .toSorted((left, right) => right.createdAt - left.createdAt)
    .slice(0, 5)
  const selected = pending.find((entry) => entry.id === selectedId)
  const expired = useTelegramRequestExpired(selected?.expiresAt)
  const projectName = (id: string) => projects.find((project) => project.id === id)?.name ?? id

  return (
    <SettingsGroup title={t('telegram.fullAccessHistory', 'Previous full-access requests')}>
      {[...pending, ...history].map((entry) => (
        <div key={entry.id} className="flex flex-wrap justify-between gap-2 py-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate text-sm font-medium">{entry.task}</p>
            <p className="text-xs text-muted-foreground">
              {[
                telegramPersonLabel(entry.requester),
                groupName(entry),
                telegramTopicLabel(t, entry.source),
                projectName(entry.projectId),
                entry.agentName
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <Badge variant={entry.status === 'pending' ? 'attention' : 'neutral'}>
              {approvalStatus(t, entry.status)}
            </Badge>
            {entry.issue && (
              <p className="text-xs text-muted-foreground">{telegramIssueText(t, entry.issue)}</p>
            )}
          </div>
          {entry.status === 'pending' && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setSelectedId(entry.id)}
            >
              {t('telegram.reviewRequest', 'Review request')}
            </Button>
          )}
        </div>
      ))}
      {!selected && error && (
        <p role="alert" className="py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {selected && (
        <TelegramTaskApprovalDialog
          requester={telegramPersonLabel(selected.requester)}
          group={groupName(selected)}
          topic={telegramTopicLabel(t, selected.source)}
          project={projectName(selected.projectId)}
          agent={selected.agentName}
          task={selected.task}
          canApprove={!expired && !selected.issue}
          busy={busy}
          disabled={disabled || expired}
          error={expired ? telegramIssueText(t, { code: 'approval_expired' }) : error}
          onClose={() => setSelectedId(null)}
          onDecide={(decision) => {
            void run((daemon) => telegramApi.decideFullAccess(daemon, selected.id, decision)).then(
              (saved) => {
                if (saved) setSelectedId(null)
              }
            )
          }}
        />
      )}
    </SettingsGroup>
  )
}
