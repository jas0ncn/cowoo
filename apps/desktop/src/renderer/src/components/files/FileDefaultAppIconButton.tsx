import { isPdfFilePath, type FileLocation } from '@cowoo/shared'
import { AlertCircle, ExternalLink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { isDesktopDefaultAppAvailable, useOpenInDefaultApp } from './use-open-in-default-app'
import type { BrowserWorkspace } from './use-workspace-file-request'

const ERROR_RING_DURATION_MS = 1500

export function FileDefaultAppIconButton({
  file,
  workspace,
  address,
  displayName,
  attachmentId,
  missing = false
}: {
  readonly file: FileLocation
  readonly workspace: BrowserWorkspace
  readonly address: string
  readonly displayName?: string
  readonly attachmentId?: string
  readonly missing?: boolean
}) {
  const { t } = useTranslation()
  const openInDefaultApp = useOpenInDefaultApp()
  const [openError, setOpenError] = useState(false)
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setOpenError(false)
    if (errorTimerRef.current !== null) {
      clearTimeout(errorTimerRef.current)
      errorTimerRef.current = null
    }
  }, [file.path, file.localPath, attachmentId])

  useEffect(() => {
    return () => {
      if (errorTimerRef.current !== null) clearTimeout(errorTimerRef.current)
    }
  }, [])

  const targetPath = file.workspacePath ?? file.path
  const nameForKind = displayName ?? targetPath
  const isAttachment = Boolean(attachmentId && workspace.threadId)
  if (
    !isDesktopDefaultAppAvailable() ||
    (!isAttachment && (file.isDirectory || !isPdfFilePath(nameForKind)))
  ) {
    return null
  }

  const missingReason = t('fileManager.errorNotFound', 'Path does not exist or has been moved')
  if (missing) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex shrink-0 cursor-not-allowed">
            <Button
              variant="ghost"
              size="icon-sm"
              disabled
              aria-label={missingReason}
              className="shrink-0 opacity-40"
            >
              <ExternalLink />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{missingReason}</TooltipContent>
      </Tooltip>
    )
  }

  const actionLabel = t('artifacts.openDefaultApp', 'Open in default app')

  async function handleOpen() {
    const result = isAttachment
      ? await openInDefaultApp({
          kind: 'attachment',
          threadId: workspace.threadId!,
          attachmentId: attachmentId!,
          displayPath: displayName ?? address
        })
      : await openInDefaultApp({
          kind: 'file',
          workspace,
          path: targetPath,
          displayPath: address,
          localPath: file.localPath
        })
    if (!result.ok) {
      if (errorTimerRef.current !== null) clearTimeout(errorTimerRef.current)
      setOpenError(true)
      errorTimerRef.current = setTimeout(() => {
        errorTimerRef.current = null
        setOpenError(false)
      }, ERROR_RING_DURATION_MS)
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={actionLabel}
          className={cn(
            'shrink-0',
            openError && 'text-destructive ring-1 ring-destructive/50 hover:text-destructive'
          )}
          onClick={() => void handleOpen()}
        >
          {openError ? <AlertCircle /> : <ExternalLink />}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{actionLabel}</TooltipContent>
    </Tooltip>
  )
}
