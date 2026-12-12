import type { Thread } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  connectThreadConnectorChannel,
  disconnectConnectorBinding,
  updateConnectorBindingStatus
} from '@/lib/daemon-client'
import { buildConnectorBindingUrl } from '@/lib/connector-links'
import { hasReadyFeishuBot, resolveThreadFeishuBinding } from '@/lib/thread-connector-state'
import { ConnectorChatLink } from '@/components/settings/connectors/ConnectorChatLink'
import { Badge } from '@/components/ui/badge'
import { useConnectorsStore } from '@/state/connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function ThreadConnectDialog({
  thread,
  onClose
}: {
  readonly thread: Thread
  onClose(): void
}) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const [groupName, setGroupName] = useState(`[Cowoo] ${thread.title}`)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const state = resolveThreadFeishuBinding(feishu, thread)
  const binding = state.kind === 'none' ? null : state.binding
  const hasReadyBot = hasReadyFeishuBot(feishu)
  const paused = binding?.status === 'paused'

  const manageBinding = async (action: 'pause' | 'resume' | 'disconnect') => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !binding) return
    setBusy(true)
    setError(null)
    try {
      if (action === 'disconnect') {
        await disconnectConnectorBinding(daemon, binding.id)
        onClose()
      } else {
        await updateConnectorBindingStatus(daemon, binding.id, action)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleConnect = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !groupName.trim()) return
    setBusy(true)
    setError(null)
    try {
      await connectThreadConnectorChannel(daemon, 'feishu', thread.id, groupName.trim())
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent showClose={!busy} className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {binding
              ? t('connectors.manageFeishuGroup', 'Feishu Group')
              : t('connectors.createFeishuGroup', 'Create Feishu Group')}
          </DialogTitle>
          <DialogDescription className={state.kind === 'standalone' ? 'sr-only' : undefined}>
            {binding
              ? state.kind === 'topic'
                ? t('connectors.syncedViaProjectGroupNote', 'Synced via project topic group.')
                : binding.groupName
              : t(
                  'connectors.connectThreadDesc',
                  'Create a dedicated Feishu group synced with this task thread.'
                )}
          </DialogDescription>
        </DialogHeader>

        {binding ? (
          <div className="flex flex-wrap items-center gap-2">
            <ConnectorChatLink
              label={binding.groupName}
              url={buildConnectorBindingUrl(feishu, binding)}
              tooltip={t('connectors.openInFeishu', 'Open in Feishu')}
            />
            <Badge variant={paused ? 'attention' : 'ready'}>
              {paused ? t('connectors.paused', 'Paused') : t('connectors.active', 'Active')}
            </Badge>
            {state.kind === 'standalone' && (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void manageBinding(paused ? 'resume' : 'pause')}
                >
                  {paused
                    ? t('connectors.resumeSync', 'Resume Sync')
                    : t('connectors.pauseSync', 'Pause Sync')}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void manageBinding('disconnect')}
                >
                  {t('connectors.disconnect', 'Disconnect')}
                </Button>
              </>
            )}
          </div>
        ) : !hasReadyBot ? (
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>{t('connectors.createChiefFirst', 'Create Chief Bot in Settings first.')}</p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                onClose()
                useUiShellStore.getState().openSettings('connectors')
              }}
            >
              {t('connectors.openConnectorsSettings', 'Open Settings')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <FormField label={t('connectors.feishuGroupName', 'Feishu Group Name')}>
              <Input
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                disabled={busy}
              />
            </FormField>
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {binding ? t('common.close', 'Close') : t('common.cancel', 'Cancel')}
          </Button>
          {!binding && hasReadyBot && (
            <Button
              type="button"
              disabled={busy || !groupName.trim()}
              onClick={() => void handleConnect()}
            >
              {t('common.create', 'Create')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
