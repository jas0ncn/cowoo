import type {
  Agent,
  InteractionResponseInput,
  PendingConnectorAuthInteraction
} from '@cowoo/shared'
import { ChevronDown, ChevronRight, Lock, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConnectorManualForm } from '@/components/settings/connectors/ConnectorManualForm'
import { ConnectorQrPanel } from '@/components/settings/connectors/ConnectorQrPanel'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { refreshConnectorAuthSession, submitManualConnectorAuth } from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'

interface ConnectorAuthInteractionCardProps {
  readonly interaction: PendingConnectorAuthInteraction
  readonly agent?: Agent
  readonly busy: boolean
  onRespond(response: InteractionResponseInput): void
}

export function ConnectorAuthInteractionCard({
  interaction,
  agent,
  busy,
  onRespond
}: ConnectorAuthInteractionCardProps) {
  const { t } = useTranslation()
  const liveSession = useConnectorsStore((s) => s.authSessions[interaction.sessionId])
  const [manualOpen, setManualOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [manualError, setManualError] = useState<string | null>(null)

  const status = liveSession?.status ?? interaction.status
  const qrUrl = liveSession?.qrUrl ?? interaction.qrUrl
  const expiresAt = liveSession?.expiresAt ?? interaction.expiresAt
  const errorMessage = liveSession?.errorMessage ?? interaction.errorMessage

  const title = interaction.targetAgentName
    ? t('connectors.authorizeAgentBotTitle', {
        name: interaction.targetAgentName,
        defaultValue: 'Authorize Feishu Bot for @{{name}}'
      })
    : t('connectors.authorizeDefaultBotTitle', 'Authorize Feishu Default Bot')

  const description = interaction.targetAgentName
    ? t('connectors.authorizeAgentBotDesc', {
        name: interaction.targetAgentName,
        defaultValue:
          'Scan with Feishu mobile to create/bind a dedicated Bot for @{{name}}. Credentials are encrypted locally by Daemon and never enter chat history or LLM context.'
      })
    : t(
        'connectors.authorizeDefaultBotDesc',
        'Scan with Feishu mobile to create/bind your default Bot. Credentials are encrypted locally by Daemon and never enter chat history or LLM context.'
      )

  const handleRefresh = () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setSubmitting(true)
    void refreshConnectorAuthSession(daemon, interaction.provider, interaction.sessionId)
      .then(({ session }) => useConnectorsStore.getState().applyAuthSession(session))
      .finally(() => setSubmitting(false))
  }

  return (
    <div className="space-y-3">
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-status-working/15 text-status-working">
          <ShieldAlert className="size-3.5" />
        </span>
        {agent && <AgentAvatar agent={agent} size="sm" className="size-5 text-[10px]" />}
        <span className="truncate font-semibold text-foreground">
          {agent?.name ?? t('agent.genericName', 'Agent')}
        </span>
        <span className="text-muted-foreground">
          {t('connectors.localBotAuthTitle', 'Local Bot authorization')}
        </span>
        <Badge variant="neutral" className="ml-auto rounded-md font-mono text-[11px]">
          configure_connector_bot
        </Badge>
      </div>

      <ConnectorQrPanel
        compact
        status={status}
        qrUrl={qrUrl}
        expiresAt={expiresAt}
        errorMessage={errorMessage}
        title={title}
        description={description}
        busy={busy || submitting}
        onRefresh={handleRefresh}
      />

      {manualOpen && (
        <ConnectorManualForm
          busy={busy || submitting}
          error={manualError}
          localOnlyHint
          onSubmit={async (creds) => {
            const daemon = useWorkspaceStore.getState().daemon
            if (!daemon) return
            setSubmitting(true)
            setManualError(null)
            try {
              await submitManualConnectorAuth(
                daemon,
                interaction.provider,
                interaction.sessionId,
                creds
              )
            } catch (err) {
              setManualError(err instanceof Error ? err.message : String(err))
            } finally {
              setSubmitting(false)
            }
          }}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setManualOpen((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition hover:bg-accent hover:text-foreground"
        >
          {manualOpen ? (
            <ChevronDown className="size-3.5" />
          ) : (
            <ChevronRight className="size-3.5" />
          )}
          <span>{t('connectors.enterCredentialsLocally', 'Enter App ID & Secret locally')}</span>
          <Badge variant="neutral" className="gap-1 text-[10px]">
            <Lock className="size-2.5" />
            {t('connectors.localOnly', 'Local-only')}
          </Badge>
        </button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || submitting}
          onClick={() => onRespond({ kind: 'connector_auth', cancelled: true })}
        >
          {t('common.cancel', 'Cancel')}
        </Button>
      </div>
    </div>
  )
}
