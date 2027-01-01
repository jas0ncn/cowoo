import type { Agent, Project, TelegramBotSummary } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { telegramApi } from '@/lib/telegram-connector-api'
import { TelegramBotStatusRow } from './TelegramBotStatusRow'
import { TelegramConfirmDialog } from './TelegramConfirmDialog'
import { TelegramProjectSelect } from './TelegramProjectSelect'
import { TelegramTokenForm } from './TelegramTokenForm'
import { telegramIssueText } from './telegram-copy'
import { useTelegramAction } from './use-telegram-action'

export function TelegramBotConfiguration({
  bot,
  agent,
  projects,
  disabled
}: {
  readonly bot: TelegramBotSummary | null
  readonly agent?: Agent
  readonly projects: readonly Project[]
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const [tokenOpen, setTokenOpen] = useState(false)
  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'disconnect' | 'webhook' | null>(null)
  const { run, busy, error, clearError } = useTelegramAction()
  const blocked = busy || disabled
  const global = agent?.scope === 'global'
  const defaultProject = (bot ? bot.defaultProjectId : defaultProjectId) ?? ''
  const webhook = bot?.status === 'webhook_conflict'
  const canSubmit = !blocked && (!global || Boolean(defaultProject))

  const updateToken = async (token: string) => {
    const saved = await run((daemon) => {
      if (bot) return telegramApi.updateBot(daemon, bot.id, { token })
      if (agent) {
        return telegramApi.createBot(daemon, {
          role: 'agent',
          agentId: agent.id,
          ...(global && defaultProject ? { defaultProjectId: defaultProject } : {}),
          token
        })
      }
      return telegramApi.createBot(daemon, { role: 'woo', token })
    })
    if (saved) setTokenOpen(false)
  }

  const disconnect = t('connectors.disconnect', 'Disconnect')
  const switchToPolling = t('telegram.switchToPolling', 'Switch to polling')

  return (
    <>
      {bot && (
        <>
          <TelegramBotStatusRow
            bot={bot}
            disabled={blocked}
            onToggle={(enabled) =>
              void run((daemon) => telegramApi.updateBot(daemon, bot.id, { enabled }))
            }
          />
          {(bot.issue || webhook || bot.status === 'invalid_token') && (
            <p role="status" className="py-2 text-xs text-status-attention">
              {webhook
                ? t(
                    'telegram.webhookHelp',
                    'Confirm the webhook change to let Cowoo receive updates.'
                  )
                : telegramIssueText(t, bot.issue ?? { code: 'invalid_token' })}
            </p>
          )}
        </>
      )}
      {global && (
        <div className="py-3">
          <TelegramProjectSelect
            label={t('connectors.defaultDirectProject', 'Default Direct-Chat Project')}
            value={defaultProject}
            disabled={blocked}
            projects={projects}
            onChange={(projectId) =>
              bot
                ? void run((daemon) =>
                    telegramApi.updateBot(daemon, bot.id, { defaultProjectId: projectId })
                  )
                : setDefaultProjectId(projectId)
            }
          />
        </div>
      )}
      {(!bot || tokenOpen) && (
        <TelegramTokenForm
          busy={busy}
          disabled={!canSubmit}
          onSubmit={(token) => void updateToken(token)}
          onCancel={
            bot
              ? () => {
                  setTokenOpen(false)
                  clearError()
                }
              : undefined
          }
        />
      )}
      {bot && (
        <div className="flex flex-wrap gap-2 py-3">
          {webhook && (
            <Button
              type="button"
              size="xs"
              disabled={blocked}
              onClick={() => setConfirm('webhook')}
            >
              {switchToPolling}
            </Button>
          )}
          {!tokenOpen && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={blocked}
              onClick={() => setTokenOpen(true)}
            >
              {t('telegram.updateToken', 'Update token')}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={blocked}
            onClick={() => setConfirm('disconnect')}
          >
            {disconnect}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      {bot && confirm && (
        <TelegramConfirmDialog
          title={confirm === 'webhook' ? switchToPolling : disconnect}
          description={
            confirm === 'webhook'
              ? t(
                  'telegram.replaceWebhook',
                  'Remove this bot’s existing webhook so Cowoo can receive messages. The service using the webhook will stop receiving updates.'
                )
              : t('telegram.disconnectBot', 'Stop sending and receiving messages with @{{bot}}?', {
                  bot: bot.username
                })
          }
          busy={busy}
          disabled={disabled}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            setConfirm(null)
            void run((daemon) =>
              confirm === 'webhook'
                ? telegramApi.switchToPolling(daemon, bot.id)
                : telegramApi.disconnectBot(daemon, bot.id)
            )
          }}
        />
      )}
    </>
  )
}
