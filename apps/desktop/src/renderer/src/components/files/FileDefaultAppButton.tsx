import { supportsDefaultAppOpen, type FileLocation } from '@cowoo/shared'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { BrowserWorkspace } from './use-workspace-file-request'

export function FileDefaultAppButton({
  file,
  workspace
}: {
  file: FileLocation
  workspace: BrowserWorkspace
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<'idle' | 'opening' | 'error'>('idle')
  const open = window.cowooDesktop?.openFileInDefaultApp
  const path = file.localPath
  if (!open || !path || !file.workspacePath || file.isDirectory || !supportsDefaultAppOpen(path))
    return null
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={status === 'opening'}
        onClick={() => {
          setStatus('opening')
          void open({
            path,
            projectId: workspace.projectId,
            threadId: workspace.threadId ?? undefined
          }).then(
            (result) => setStatus(result.ok ? 'idle' : 'error'),
            () => setStatus('error')
          )
        }}
      >
        <ExternalLink className="size-3.5" /> {t('artifacts.openDefaultApp')}
      </Button>
      {status === 'error' && (
        <p role="alert" className="w-full text-xs text-destructive">
          {t('artifacts.openFailed')}
        </p>
      )}
    </>
  )
}
