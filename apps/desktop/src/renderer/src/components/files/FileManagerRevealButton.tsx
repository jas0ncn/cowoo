import type { FileLocation } from '@cowoo/shared'
import { AlertCircle, FolderOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import {
  fileManagerActionLabel,
  isDesktopFileManagerAvailable,
  resolveFileManagerMode
} from './file-manager-labels'
import { useOpenInFileManager } from './use-open-in-file-manager'
import type { BrowserWorkspace } from './use-workspace-file-request'

const ERROR_RING_DURATION_MS = 1500

export function FileManagerRevealButton({
  file,
  workspace,
  address,
  attachmentId,
  missing = false,
  onActionSuccess
}: {
  file: FileLocation
  workspace: BrowserWorkspace
  address: string
  attachmentId?: string
  missing?: boolean
  onActionSuccess?: () => void
}) {
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const [revealError, setRevealError] = useState(false)
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setRevealError(false)
    if (errorTimerRef.current !== null) {
      clearTimeout(errorTimerRef.current)
      errorTimerRef.current = null
    }
  }, [file.path, file.localPath])

  useEffect(() => {
    return () => {
      if (errorTimerRef.current !== null) clearTimeout(errorTimerRef.current)
    }
  }, [])

  if (!isDesktopFileManagerAvailable()) return null

  const targetPath = file.workspacePath ?? file.path
  const mode = resolveFileManagerMode(targetPath, Boolean(file.isDirectory))
  const actionLabel = fileManagerActionLabel(t, mode)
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
              <FolderOpen className="size-3.5" />
              <span>{actionLabel}</span>
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="left">{missingReason}</TooltipContent>
      </Tooltip>
    )
  }

  async function handleReveal() {
    let result: { ok: boolean }
    if (attachmentId && workspace.threadId) {
      const daemon = useWorkspaceStore.getState().daemon
      if (!daemon) {
        result = { ok: false }
      } else {
        try {
          const meta = await daemonFetch<{ path: string }>(
            daemon,
            `/api/threads/${encodeURIComponent(workspace.threadId)}/attachments/${encodeURIComponent(attachmentId)}/meta`
          )
          result = await openInFileManager({
            workspace,
            path: meta.path,
            displayPath: address,
            mode: 'reveal',
            localPath: meta.path
          })
        } catch {
          result = { ok: false }
        }
      }
    } else {
      result = await openInFileManager({
        workspace,
        path: targetPath,
        displayPath: address,
        mode,
        localPath: file.localPath
      })
    }
    if (result.ok) {
      onActionSuccess?.()
      return
    }
    if (errorTimerRef.current !== null) clearTimeout(errorTimerRef.current)
    setRevealError(true)
    errorTimerRef.current = setTimeout(() => {
      errorTimerRef.current = null
      setRevealError(false)
    }, ERROR_RING_DURATION_MS)
  }

  return (
    <Button
      variant="ghost"
      size="xs"
      className={cn(
        'w-full justify-start gap-2 px-2 text-xs',
        revealError && 'text-destructive ring-1 ring-destructive/50 hover:text-destructive'
      )}
      onClick={() => void handleReveal()}
    >
      {revealError ? <AlertCircle className="size-3.5" /> : <FolderOpen className="size-3.5" />}
      <span>{actionLabel}</span>
    </Button>
  )
}
