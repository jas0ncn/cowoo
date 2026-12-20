import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RecentMemoryChange } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { useUiShellStore } from '@/state/ui-shell-store'
import { memoryBase, useMemoryAction, useMemoryQuery, invalidateMemories } from './memory-client'
export function MemoryReceipt({ show }: { show: (id: string) => void }) {
  const { t } = useTranslation()
  const { data } = useMemoryQuery<RecentMemoryChange | null>(memoryBase() + '/receipt')
  const { run, busy, error } = useMemoryAction()
  const [dismissed, dismiss] = useState<string>()
  useEffect(() => {
    if (!data) return
    const timer = setTimeout(invalidateMemories, Math.max(0, data.expiresAt - Date.now() + 50))
    return () => clearTimeout(timer)
  }, [data])
  if (!data || data.expiresAt <= Date.now() || dismissed === data.previousOperationId) return null
  const { id, revision, previousOperationId } = data
  const profile = id === 'profile'
  return (
    <div
      role="status"
      className="thread-content-column flex flex-wrap items-center justify-center gap-1 text-xs text-muted-foreground"
    >
      <Button
        variant="link"
        size="xs"
        onClick={() => (profile ? useUiShellStore.getState().openSettings('woo') : show(id))}
      >
        {t('recall.' + (profile ? 'profile' : data.status))}
      </Button>
      <Button
        variant="ghost"
        size="xs"
        disabled={busy}
        onClick={() =>
          void run(
            '/api/owner/' + (profile ? 'profile' : 'memories') + '/undo',
            { id, revision, previousOperationId },
            () => dismiss(previousOperationId)
          )
        }
      >
        {t('recall.undo')}
      </Button>
      {error && t('recall.' + error)}
    </div>
  )
}
