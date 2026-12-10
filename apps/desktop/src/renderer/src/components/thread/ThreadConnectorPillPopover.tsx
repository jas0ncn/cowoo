import type { Agent, Thread } from '@cowoo/shared'
import { Pause, Play } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConnectorChatLink } from '@/components/settings/connectors/ConnectorChatLink'
import { FeishuGlyph } from '@/components/settings/connectors/FeishuGlyph'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { buildConnectorBindingUrl, buildConnectorBotChatUrl } from '@/lib/connector-links'
import { disconnectConnectorBinding, updateConnectorBindingStatus } from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function ThreadConnectorPillPopover({
  projectId,
  thread,
  directAgent
}: {
  readonly projectId: string | null
  readonly thread: Thread | null
  readonly directAgent?: Agent
}) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const [busy, setBusy] = useState(false)

  if (!feishu || !projectId) return null

  if (directAgent) {
    const agentBot = feishu.agentBots.find((b) => b.agentId === directAgent.id)
    if (!agentBot || !agentBot.enabled) return null
    if (directAgent.scope === 'global' && agentBot.defaultProjectId !== projectId) return null
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium text-foreground transition hover:bg-accent"
          >
            <span className="size-1.5 rounded-full bg-status-ready" />
            <span>{t('connectors.feishuShort', 'Feishu')}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60 space-y-1.5 p-3">
          <ConnectorChatLink
            label={agentBot.botName || agentBot.externalAppId}
            url={buildConnectorBotChatUrl('feishu', agentBot)}
            tooltip={t('connectors.openInFeishu', 'Open in Feishu')}
            leading={<FeishuGlyph className="shrink-0 text-brand-text" />}
          />
          <p className="text-xs text-muted-foreground">
            {t('connectors.directBotConnectedNote', 'Connected to Feishu via dedicated agent bot.')}
          </p>
        </PopoverContent>
      </Popover>
    )
  }

  if (!thread) return null

  const threadBinding = feishu.bindings.find(
    (b) => b.scope === 'thread' && b.threadId === thread.id
  )
  const isTopicLinked = feishu.topicLinkedThreadIds.includes(thread.id)
  const projectBinding = isTopicLinked
    ? feishu.bindings.find((b) => b.scope === 'project' && b.projectId === projectId)
    : undefined
  const binding = threadBinding ?? projectBinding
  if (!binding) return null

  const isViaProject = !threadBinding && Boolean(projectBinding)
  const isPaused = binding.status === 'paused'

  const togglePause = () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    void updateConnectorBindingStatus(daemon, binding.id, isPaused ? 'resume' : 'pause').finally(
      () => setBusy(false)
    )
  }

  const handleDisconnect = () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    void disconnectConnectorBinding(daemon, binding.id).finally(() => setBusy(false))
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium text-foreground transition hover:bg-accent"
        >
          <span
            className={
              isPaused
                ? 'size-1.5 rounded-full bg-status-attention'
                : 'size-1.5 rounded-full bg-status-ready'
            }
          />
          <span>
            {isPaused ? t('connectors.paused', 'Paused') : t('connectors.feishuShort', 'Feishu')}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <ConnectorChatLink
            label={binding.groupName}
            url={buildConnectorBindingUrl(feishu, binding)}
            tooltip={t('connectors.openInFeishu', 'Open in Feishu')}
            leading={<FeishuGlyph className="shrink-0 text-brand-text" />}
          />
          <Badge variant={isPaused ? 'attention' : 'ready'} className="text-[10px]">
            {isPaused ? t('connectors.paused', 'Paused') : t('connectors.active', 'Active')}
          </Badge>
        </div>

        {isViaProject && (
          <p className="rounded-lg border border-border bg-muted/35 p-2.5 text-xs leading-relaxed text-muted-foreground">
            {t('connectors.syncedViaProjectGroupNote', 'Synced via project topic-message group.')}
          </p>
        )}

        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            className={isViaProject ? 'w-full' : undefined}
            onClick={togglePause}
          >
            {isPaused ? <Play className="size-3" /> : <Pause className="size-3" />}
            {isPaused
              ? t('connectors.resumeSync', 'Resume Sync')
              : t('connectors.pauseSync', 'Pause Sync')}
          </Button>
          {!isViaProject && (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={handleDisconnect}
            >
              {t('connectors.disconnect', 'Disconnect')}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
