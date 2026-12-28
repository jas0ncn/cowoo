import { isLocalHtmlFilePath, type FileLocation } from '@cowoo/shared'
import { AlertCircle, Globe } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import type { BrowserWorkspace } from './use-workspace-file-request'

const ERROR_RING_DURATION_MS = 1500

export function canOpenFileInExternalBrowser(file: FileLocation, displayName?: string): boolean {
  const targetPath = file.workspacePath ?? file.path
  const nameForKind = displayName ?? targetPath
  return !file.isDirectory && isLocalHtmlFilePath(nameForKind) && isDesktopHtmlBrowserAvailable()
}

export function FileExternalBrowserButton({
  file,
  workspace,
  address,
  displayName,
  missing = false,
  dirty = false,
  onActionSuccess
}: {
  file: FileLocation
  workspace: BrowserWorkspace
  address: string
  displayName?: string
  missing?: boolean
  dirty?: boolean
  onActionSuccess?: () => void
}) {
  const { t } = useTranslation()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const [openError, setOpenError] = useState(false)
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setOpenError(false)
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

  if (!canOpenFileInExternalBrowser(file, displayName)) {
    return null
  }

  const targetPath = file.workspacePath ?? file.path
  const openLabel = t('htmlPreview.openInBrowser', 'Open in browser')
  const actionLabel = dirty
    ? t('htmlPreview.openInBrowserDirty', 'Open in browser (opens saved version)')
    : openLabel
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
              <Globe className="size-3.5" />
              <span>{openLabel}</span>
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="left">{missingReason}</TooltipContent>
      </Tooltip>
    )
  }

  async function handleOpen() {
    const result = await openHtmlInBrowser({
      workspace,
      path: targetPath,
      displayPath: address,
      localPath: file.localPath,
      dirty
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
      <span className="relative inline-flex shrink-0">
        {openError ? <AlertCircle className="size-3.5" /> : <Globe className="size-3.5" />}
        {dirty && !openError && (
          <span
            aria-hidden
            className="pointer-events-none absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-status-attention"
          />
        )}
      </span>
      <span>{actionLabel}</span>
    </Button>
  )
}
