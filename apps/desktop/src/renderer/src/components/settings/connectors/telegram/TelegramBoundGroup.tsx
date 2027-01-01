import type { Agent, TelegramBotSummary, TelegramGroupBinding } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Switch } from '@/components/ui/switch'
import { telegramApi } from '@/lib/telegram-connector-api'
import { TelegramAgentSelect } from './TelegramAgentSelect'
import { TelegramConfirmDialog } from './TelegramConfirmDialog'
import { TelegramExternalButton } from './TelegramExternalButton'
import { telegramIssueText } from './telegram-copy'
import { useTelegramAction } from './use-telegram-action'

export function TelegramBoundGroup({
  binding,
  agents,
  bots,
  disabled
}: {
  readonly binding: TelegramGroupBinding
  readonly agents: readonly Agent[]
  readonly bots: readonly TelegramBotSummary[]
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const { run, busy, error } = useTelegramAction()
  const [confirmRevision, setConfirmRevision] = useState<number | null>(null)
  const blocked = disabled || busy
  const unlink = t('telegram.unbind', 'Unlink')
  const handlerLabel = t('telegram.fallbackAgent', 'Handler when no Lead is available')
  const enabledBot = bots.find(
    (bot) =>
      bot.enabled &&
      binding.bots.some(
        (entry) => entry.botId === bot.id && entry.enabled && entry.membership === 'member'
      )
  )
  const candidates = bots.filter(
    (bot) =>
      bot.role === 'woo' ||
      agents.some((agent) => agent.id === bot.agentId) ||
      binding.bots.some((entry) => entry.botId === bot.id)
  )

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium break-words">{binding.title}</span>
          <Badge variant={binding.issue ? 'attention' : 'ready'}>
            {binding.isForum
              ? t('telegram.forumGroup', 'Topics enabled')
              : t('telegram.regularGroup', 'Group')}
          </Badge>
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={blocked}
          onClick={() => setConfirmRevision(binding.revision)}
        >
          {unlink}
        </Button>
      </div>
      {binding.issue && (
        <p role="status" className="text-xs text-status-attention">
          {telegramIssueText(t, binding.issue)}
        </p>
      )}
      {binding.needsFallbackAgent && (
        <FormField label={handlerLabel}>
          <TelegramAgentSelect
            agents={agents}
            value={binding.fallbackAgentId ?? binding.effectiveAgentId ?? ''}
            label={handlerLabel}
            disabled={blocked}
            onChange={(fallbackAgentId) =>
              void run((daemon) =>
                telegramApi.updateBinding(daemon, binding.id, {
                  expectedRevision: binding.revision,
                  fallbackAgentId
                })
              )
            }
          />
          {!agents.length && (
            <p className="text-xs text-muted-foreground">
              {t('telegram.noAgents', 'Add an active agent to this project first.')}
            </p>
          )}
        </FormField>
      )}
      <ul className="space-y-2">
        {candidates.map((bot) => {
          const entry = binding.bots.find((item) => item.botId === bot.id)
          const enabled = entry?.enabled ?? false
          const needsMember =
            entry?.membership === 'not_member' || entry?.membership === 'cannot_send'
          return (
            <li key={bot.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-medium">@{bot.username}</span>
                {needsMember && (
                  <p className="text-muted-foreground">
                    {telegramIssueText(t, { code: 'bot_not_in_group' })}
                  </p>
                )}
              </div>
              <Switch
                checked={enabled}
                disabled={blocked || (!enabled && (!bot.enabled || !bot.canJoinGroups))}
                aria-label={t('telegram.enableGroupBot', 'Enable @{{bot}} for {{connection}}', {
                  bot: bot.username,
                  connection: binding.title
                })}
                onCheckedChange={(next) =>
                  void run((daemon) =>
                    telegramApi.updateBindingBot(daemon, binding.id, bot.id, binding.revision, next)
                  )
                }
              />
            </li>
          )
        })}
      </ul>
      {enabledBot && (
        <div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
          <p>
            {t(
              'telegram.groupCommands',
              'Send @{{bot}} followed by your task. Your paired account uses Full access. A mention from a member without access creates a request. Approved members can resend their task in Ask mode.',
              { bot: enabledBot.username }
            )}
          </p>
          <p>
            {t(
              'telegram.groupApproveHelp',
              'To approve a member, reply to the original request message with /approve@{{bot}} from your paired account.',
              { bot: enabledBot.username }
            )}
          </p>
        </div>
      )}
      {binding.bots.length > 0 && (
        <details className="text-xs leading-relaxed text-muted-foreground">
          <summary className="cursor-pointer font-medium">
            {t('telegram.mentionHelp', 'If @mentions do not reach the bot')}
          </summary>
          <p className="my-2">
            {t(
              'telegram.mentionPrivacy',
              'In BotFather, send /setprivacy, choose the bot and select Disable. Remove and re-add it in Telegram, then enable its switch here. Telegram will deliver regular group messages to the bot. With Group Privacy enabled, use /join@BotUsername to request access and /cowoo@BotUsername followed by your task.'
            )}
          </p>
          <TelegramExternalButton
            url="https://t.me/BotFather"
            label={t('telegram.openBotFather', 'Open BotFather')}
          />
        </details>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {confirmRevision !== null && (
        <TelegramConfirmDialog
          title={unlink}
          description={t(
            'telegram.unbindDescription',
            'Stop syncing {{group}}? Its Cowoo threads stay in this project.',
            { group: binding.title }
          )}
          busy={busy}
          disabled={disabled}
          onClose={() => setConfirmRevision(null)}
          onConfirm={() => {
            setConfirmRevision(null)
            void run((daemon) => telegramApi.unbind(daemon, binding.id, confirmRevision))
          }}
        />
      )}
    </div>
  )
}
