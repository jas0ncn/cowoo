import { QrCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Button } from '@/components/ui/button'

export function AgentConnectorEmptyState({
  agentName,
  busy,
  manualOpen,
  onConnect,
  onToggleManual
}: {
  readonly agentName: string
  readonly busy: boolean
  readonly manualOpen: boolean
  readonly onConnect: () => void
  readonly onToggleManual: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <div className="grid size-12 place-items-center rounded-2xl border border-brand-text/10">
        <ConnectorBrandIcon brand="feishu" className="size-6" />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-foreground">
        {t('connectors.agentEmptyTitle', 'Agent Bot for @{{name}}', { name: agentName })}
      </h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
        {t('connectors.agentEmptySummary', {
          name: agentName,
          defaultValue: 'DM or @mention @{{name}} in synced project groups.'
        })}
      </p>
      <Button type="button" size="sm" className="mt-6" disabled={busy} onClick={onConnect}>
        <QrCode className="size-3.5" />
        {t('connectors.createViaQr', 'Create via QR')}
      </Button>
      <button
        type="button"
        aria-expanded={manualOpen}
        onClick={onToggleManual}
        className="mt-2 text-xs text-muted-foreground transition hover:text-foreground"
      >
        {t('connectors.manualCredentials', 'Manual credentials')}
      </button>
    </div>
  )
}
