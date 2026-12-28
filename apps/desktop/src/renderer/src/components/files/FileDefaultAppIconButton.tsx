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

export function canOpenFileInDefaultApp(
  file: FileLocation,
  workspace: BrowserWorkspace,
  displayName?: string,
  attachmentId?: string
): boolean {
  if (!isDesktopDefaultAppAvailable()) return false
  if (attachmentId && workspace.threadId) return true
  const targetPath = file.workspacePath ?? file.path
  const nameForKind = displayName ?? targetPath
  return !file.isDirectory && isPdfFilePath(nameForKind)
}

export function FileDefaultAppIconButton({
  file,
  workspace,
  address,
  displayName,
  attachmentId,
  missing = false,
  onActionSuccess
}: {
  readonly file: FileLocation
  readonly workspace: BrowserWorkspace
  readonly address: string
  readonly displayName?: string
  readonly attachmentId?: string
  readonly missing?: boolean
  readonly onActionSuccess?: () => void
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

  if (!canOpenFileInDefaultApp(file, workspace, displayName, attachmentId)) {
    return null
  }

  const targetPath = file.workspacePath ?? file.path
  const isAttachment = Boolean(attachmentId && workspace.threadId)
  const actionLabel = t('artifacts.openDefaultApp', 'Open with default app')
  const missingReason = t('fileManager.errorNotFound', 'Path does not exist or has been moved')

  if (missing) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="flex w-full cursor-not-allowed">
            <Button
              variant="ghost"
              size="xs"
              disabled
              className="w-full justify-start gap-2 px-2 text-xs"
            >
              <ExternalLink className="size-3.5" />
              <span>{actionLabel}</span>
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="left">{missingReason}</TooltipContent>
      </Tooltip>
    )
  }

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
    if (result.ok) {
      onActionSuccess?.()
      return
    }
    if (errorTimerRef.current !== null) clearTimeout(errorTimerRef.current)
    setOpenError(true)
    errorTimerRef.current = setTimeout(() => {
      errorTimerRef.current = null
      setOpenError(false)
    }, ERROR_RING_DURATION_MS)
  }

  return (
    <Button
      variant="ghost"
      size="xs"
      className={cn(
        'w-full justify-start gap-2 px-2 text-xs',
        openError && 'text-destructive ring-1 ring-destructive/50 hover:text-destructive'
      )}
      onClick={() => void handleOpen()}
    >
      {openError ? <AlertCircle className="size-3.5" /> : <ExternalLink className="size-3.5" />}
      <span>{actionLabel}</span>
    </Button>
  )
}
