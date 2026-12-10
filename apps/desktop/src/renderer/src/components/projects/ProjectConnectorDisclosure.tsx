import { AlertTriangle, ChevronDown, ChevronRight, Pause, Play, Plug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FeishuGlyph } from '@/components/settings/connectors/FeishuGlyph'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  connectProjectConnectorChannel,
  disconnectConnectorBinding,
  updateConnectorBindingStatus
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function ProjectConnectorDisclosure({
  projectId,
  projectName
}: {
  readonly projectId: string
  readonly projectName: string
}) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const [open, setOpen] = useState(false)
  const [groupName, setGroupName] = useState(`[Cowoo] ${projectName}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [open])

  const binding =
    feishu?.bindings.find((b) => b.scope === 'project' && b.projectId === projectId) ?? null
  const hasReadyBot = Boolean(feishu?.defaultBot || (feishu?.agentBots.length ?? 0) > 0)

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

  return (
    <div ref={panelRef} className="rounded-xl border border-border bg-muted/15">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition hover:bg-accent/50"
      >
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <Plug className="size-3.5 text-muted-foreground" />
          {t('settings.connectorsNav', 'Connectors')}
        </span>
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          {binding ? (
            <>
              <span
                className={
                  binding.status === 'active'
                    ? 'size-1.5 rounded-full bg-status-ready'
                    : 'size-1.5 rounded-full bg-status-attention'
                }
              />
              <span>
                {t('connectors.feishuShort', 'Feishu')} ·{' '}
                {binding.status === 'active'
                  ? t('connectors.active', 'Active')
                  : t('connectors.paused', 'Paused')}
              </span>
            </>
          ) : (
            <span>{t('connectors.notConnected', 'Not connected')}</span>
          )}
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </span>
      </button>

      {open && (
        <div className="space-y-2.5 border-t border-border p-3">
          {binding ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <FeishuGlyph className="text-brand-text" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {binding.groupName}
                      </span>
                      <Badge
                        variant={binding.status === 'active' ? 'ready' : 'attention'}
                        className="text-[10px]"
                      >
                        {binding.status === 'active'
                          ? t('connectors.active', 'Active')
                          : t('connectors.paused', 'Paused')}
                      </Badge>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t('connectors.feishuShort', 'Feishu')}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      const daemon = useWorkspaceStore.getState().daemon
                      if (!daemon) return
                      setBusy(true)
                      void updateConnectorBindingStatus(
                        daemon,
                        binding.id,
                        binding.status === 'active' ? 'pause' : 'resume'
                      ).finally(() => setBusy(false))
                    }}
                  >
                    {binding.status === 'active' ? (
                      <>
                        <Pause className="size-3" />
                        {t('connectors.pause', 'Pause')}
                      </>
                    ) : (
                      <>
                        <Play className="size-3" />
                        {t('connectors.resume', 'Resume')}
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={busy}
                    onClick={() => {
                      const daemon = useWorkspaceStore.getState().daemon
                      if (!daemon) return
                      setBusy(true)
                      void disconnectConnectorBinding(daemon, binding.id).finally(() =>
                        setBusy(false)
                      )
                    }}
                  >
                    {t('connectors.disconnect', 'Disconnect')}
                  </Button>
                </div>
              </div>

              {binding.warning && (
                <div className="flex items-start gap-2 rounded-lg border border-status-attention/40 bg-status-attention/10 px-2.5 py-2 text-xs text-foreground">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-attention" />
                  <span>{binding.warning.message}</span>
                </div>
              )}
            </div>
          ) : !hasReadyBot ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t('connectors.connectBotFirst', 'Connect a Feishu Bot in Settings first.')}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => {
                  useUiShellStore.getState().closeProjectEditor()
                  useUiShellStore.getState().openSettings('connectors')
                }}
              >
                {t('connectors.openConnectorsSettings', 'Open Settings')}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="block space-y-1 text-xs text-muted-foreground">
                <span>{t('connectors.feishuGroupName', 'Feishu Group Name')}</span>
                <Input
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  disabled={busy}
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {t('connectors.topicMessageGroup', 'Topic-message group')}
                </span>
                <Button
                  type="button"
                  size="xs"
                  disabled={busy || !groupName.trim()}
                  onClick={() => void handleConnect()}
                >
                  {t('connectors.connectToFeishu', 'Connect to Feishu')}
                </Button>
              </div>
              {error && <p className="text-xs text-destructive">{error}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
