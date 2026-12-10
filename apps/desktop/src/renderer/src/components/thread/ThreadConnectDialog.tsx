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
import { connectThreadConnectorChannel } from '@/lib/daemon-client'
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

  const isTopicLinked = Boolean(feishu?.topicLinkedThreadIds.includes(thread.id))
  const projectBinding = isTopicLinked
    ? (feishu?.bindings.find((b) => b.scope === 'project' && b.projectId === thread.projectId) ??
      null)
    : null
  const hasReadyBot = Boolean(feishu?.defaultBot || (feishu?.agentBots.length ?? 0) > 0)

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
          <DialogTitle>{t('connectors.connectThreadTitle', 'Connect to channel')}</DialogTitle>
          <DialogDescription>
            {t(
              'connectors.connectThreadDesc',
              'Create a dedicated Feishu group synced with this task thread.'
            )}
          </DialogDescription>
        </DialogHeader>

        {projectBinding ? (
          <p className="rounded-lg border border-border bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
            {t(
              'connectors.syncedViaProjectGroupNote',
              'Synced via project topic-message group. Standalone group is disabled to avoid duplicates.'
            )}
          </p>
        ) : !hasReadyBot ? (
          <div className="space-y-2 text-xs text-muted-foreground">
            <p>{t('connectors.connectBotFirst', 'Connect a Feishu Bot in Settings first.')}</p>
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
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {!projectBinding && hasReadyBot && (
            <Button
              type="button"
              disabled={busy || !groupName.trim()}
              onClick={() => void handleConnect()}
            >
              {t('connectors.connectToFeishu', 'Connect to Feishu')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
