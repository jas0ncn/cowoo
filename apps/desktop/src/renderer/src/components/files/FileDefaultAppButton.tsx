import { isPdfFilePath, supportsDefaultAppOpen, type FileLocation } from '@cowoo/shared'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { BrowserWorkspace } from './use-workspace-file-request'

export function FileDefaultAppButton({
  file,
  workspace,
  attachmentId,
  variant = 'outline'
}: {
  readonly file: FileLocation
  readonly workspace: BrowserWorkspace
  readonly attachmentId?: string
  readonly variant?: 'default' | 'outline'
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<'idle' | 'opening' | 'error'>('idle')
  const open = window.cowooDesktop?.openFileInDefaultApp
  const isAttachment = Boolean(attachmentId && workspace.threadId)
  const path = file.localPath
  const allowedFile =
    Boolean(path) &&
    !file.isDirectory &&
    supportsDefaultAppOpen(path!) &&
    (Boolean(file.workspacePath) || isPdfFilePath(path!))

  if (!open || (!isAttachment && !allowedFile)) return null

  return (
    <>
      <Button
        variant={variant}
        size="sm"
        disabled={status === 'opening'}
        onClick={() => {
          setStatus('opening')
          const request = isAttachment
            ? { threadId: workspace.threadId!, attachmentId: attachmentId! }
            : {
                path: path!,
                projectId: workspace.projectId,
                threadId: workspace.threadId ?? undefined
              }
          void open(request).then(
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
