import { AlertTriangle, Pause, Play } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConnectorChatLink } from '@/components/settings/connectors/ConnectorChatLink'
import { ConnectorBrandIcon } from '@/components/settings/connectors/ConnectorBrandIcon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { hasReadyFeishuBot } from '@/lib/thread-connector-state'
import { buildConnectorBindingUrl, resolveFeishuChiefMentionName } from '@/lib/connector-links'
import {
  connectProjectConnectorChannel,
  disconnectConnectorBinding,
  updateConnectorBindingStatus
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function ProjectConnectorPanel({
  projectId,
  projectName,
  onBeforeOpenSettings,
  leadName,
  inline = false,
  onCancel
}: {
  readonly projectId: string
  readonly projectName: string
  readonly leadName?: string
  readonly inline?: boolean
  readonly onCancel?: () => void
  readonly onBeforeOpenSettings?: () => void
}) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const workspaceLead = useWorkspaceStore((s) => {
    const leadId = s.projects.find((project) => project.id === projectId)?.managerAgentId
    return s.agentsByProject[projectId]?.find((agent) => agent.id === leadId)?.name
  })
  const rule = !inline && (
    <p className="rounded-md bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
      {t('connectors.topicRule', {
        bot: resolveFeishuChiefMentionName(
          feishu?.defaultBot,
          t('connectors.chiefBot', 'Chief Bot')
        ),
        lead: leadName ?? workspaceLead ?? t('connectors.projectLead', 'Lead'),
        defaultValue: '1 Feishu topic = 1 Cowoo Thread. @{{bot}} routes to {{lead}}.'
      })}
    </p>
  )
  const [groupName, setGroupName] = useState(`[Cowoo] ${projectName}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const binding =
    feishu?.bindings.find((b) => b.scope === 'project' && b.projectId === projectId) ?? null
  const isActive = binding?.status === 'active'
  const hasReadyBot = hasReadyFeishuBot(feishu)

  const runBindingAction = (action: 'pause' | 'resume' | 'disconnect') => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !binding) return
    setBusy(true)
    const task =
      action === 'disconnect'
        ? disconnectConnectorBinding(daemon, binding.id)
        : updateConnectorBindingStatus(daemon, binding.id, action)
    setError(null)
    void task.catch((err: Error) => setError(err.message)).finally(() => setBusy(false))
  }

  const handleConnect = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      await connectProjectConnectorChannel(
        daemon,
        'feishu',
        projectId,
        groupName.trim() || undefined
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  if (binding) {
    return (
      <div className="space-y-2">
        {rule}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex shrink-0 items-center">
                  <ConnectorBrandIcon brand="feishu" />
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">{t('connectors.feishuShort', 'Feishu')}</TooltipContent>
            </Tooltip>
            <ConnectorChatLink
              label={binding.groupName}
              url={buildConnectorBindingUrl(feishu, binding)}
              tooltip={t('connectors.openInFeishu', 'Open in Feishu')}
            />
            <Badge variant={isActive ? 'ready' : 'attention'} className="shrink-0 text-[10px]">
              {isActive ? t('connectors.active', 'Active') : t('connectors.paused', 'Paused')}
            </Badge>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => runBindingAction(isActive ? 'pause' : 'resume')}
            >
              {isActive ? <Pause className="size-3" /> : <Play className="size-3" />}
              {isActive ? t('connectors.pause', 'Pause') : t('connectors.resume', 'Resume')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={() => runBindingAction('disconnect')}
            >
              {t('connectors.disconnect', 'Disconnect')}
            </Button>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        {binding.warning && (
          <div className="flex items-start gap-2 rounded-lg border border-status-attention/40 bg-status-attention/10 px-2.5 py-2 text-xs text-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-attention" />
            <span>{binding.warning.message}</span>
          </div>
        )}
      </div>
    )
  }

  if (!hasReadyBot) {
    return (
      <div className="space-y-2 text-xs text-muted-foreground">
        {rule}
        <span>{t('connectors.createChiefFirst', 'Create Chief Bot in Settings first.')}</span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            onBeforeOpenSettings?.()
            useUiShellStore.getState().openSettings('connectors')
          }}
        >
          {t('connectors.openConnectorsSettings', 'Open Settings')}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {rule}
      <label className="block space-y-1 text-xs text-muted-foreground">
        <span>{t('connectors.feishuGroupName', 'Feishu Group Name')}</span>
        <Input value={groupName} onChange={(e) => setGroupName(e.target.value)} disabled={busy} />
      </label>
      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          disabled={busy || !groupName.trim()}
          onClick={() => void handleConnect()}
        >
          {inline
            ? t('common.create', 'Create')
            : t('connectors.createTopicGroup', 'Create Topic Group')}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
