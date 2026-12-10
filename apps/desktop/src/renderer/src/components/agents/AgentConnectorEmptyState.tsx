import { Lock, MessageSquare, QrCode, Users } from 'lucide-react'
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
  const benefits = [
    {
      icon: MessageSquare,
      text: t('connectors.benefitDirect', 'Chat with @{{name}} directly from Feishu', {
        name: agentName
      })
    },
    {
      icon: Users,
      text: t('connectors.benefitGroups', 'Reply in Feishu groups as its own bot')
    },
    {
      icon: Lock,
      text: t(
        'connectors.benefitPrivate',
        'Credentials stay encrypted on this device and never reach the model'
      )
    }
  ]

  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <div className="grid size-12 place-items-center rounded-2xl border border-brand-text/10">
        <ConnectorBrandIcon brand="feishu" className="size-6" />
      </div>
      <h3 className="mt-4 text-sm font-semibold text-foreground">
        {t('connectors.agentEmptyTitle', 'Connect @{{name}} to Feishu', { name: agentName })}
      </h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
        {t(
          'connectors.agentDialogDesc',
          'Connect a dedicated Feishu Bot for direct chat and independent group replies.'
        )}
      </p>
      <ul className="mt-5 space-y-2 text-left">
        {benefits.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-2.5 text-xs text-muted-foreground">
            <Icon aria-hidden="true" className="size-3.5 shrink-0 text-foreground/70" />
            {text}
          </li>
        ))}
      </ul>
      <Button type="button" size="sm" className="mt-6" disabled={busy} onClick={onConnect}>
        <QrCode className="size-3.5" />
        {t('connectors.connectWithQr', 'Connect with Feishu QR')}
      </Button>
      <button
        type="button"
        aria-expanded={manualOpen}
        onClick={onToggleManual}
        className="mt-2 text-xs text-muted-foreground transition hover:text-foreground"
      >
        {t('connectors.enterManualShort', 'Enter App ID & Secret manually')}
      </button>
    </div>
  )
}
