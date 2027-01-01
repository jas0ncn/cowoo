import type { Agent, TelegramBotSummary } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { FormField } from '@/components/ui/form-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { TelegramAgentSelect } from './TelegramAgentSelect'

export function TelegramGroupSetupFields({
  bots,
  botId,
  fallback,
  disabled,
  onSelectBot
}: {
  readonly bots: readonly TelegramBotSummary[]
  readonly botId: string
  readonly fallback: {
    readonly agents: readonly Agent[]
    readonly agentId: string
    onChange(agentId: string): void
  } | null
  readonly disabled: boolean
  onSelectBot(botId: string): void
}) {
  const { t } = useTranslation()
  const botLabel = t('telegram.groupBot', 'Bot to add')
  const fallbackLabel = t('telegram.fallbackAgent', 'Handler when no Lead is available')
  return (
    <>
      <FormField label={botLabel}>
        <Select value={botId} disabled={disabled || !bots.length} onValueChange={onSelectBot}>
          <SelectTrigger aria-label={botLabel}>
            <SelectValue
              placeholder={t(
                'telegram.botUnavailable',
                'Enable a connected Telegram bot and try again.'
              )}
            />
          </SelectTrigger>
          <SelectContent>
            {bots.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                @{bot.username}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      {fallback && (
        <FormField label={fallbackLabel}>
          <TelegramAgentSelect
            agents={fallback.agents}
            value={fallback.agentId}
            label={fallbackLabel}
            disabled={disabled}
            onChange={fallback.onChange}
          />
          {!fallback.agentId && (
            <p className="text-xs text-muted-foreground">
              {t('telegram.noAgents', 'Add an active agent to this project first.')}
            </p>
          )}
        </FormField>
      )}
    </>
  )
}
