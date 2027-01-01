import type { Agent } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

export function TelegramAgentSelect({
  agents,
  value,
  disabled,
  label,
  onChange
}: {
  readonly agents: readonly Agent[]
  readonly value: string
  readonly disabled: boolean
  readonly label: string
  onChange(agentId: string): void
}) {
  const { t } = useTranslation()
  return (
    <Select value={value} disabled={disabled || !agents.length} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={t('telegram.pickAgent', 'Choose an agent')} />
      </SelectTrigger>
      <SelectContent>
        {agents.map((agent) => (
          <SelectItem key={agent.id} value={agent.id}>
            {agent.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
