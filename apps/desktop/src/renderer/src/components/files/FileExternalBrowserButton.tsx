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

export function FileExternalBrowserButton({
  file,
  workspace,
  address,
  displayName,
  missing = false,
  dirty = false
}: {
  file: FileLocation
  workspace: BrowserWorkspace
  address: string
  displayName?: string
  missing?: boolean
  dirty?: boolean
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

  const targetPath = file.workspacePath ?? file.path
  const nameForKind = displayName ?? targetPath
  if (file.isDirectory || !isLocalHtmlFilePath(nameForKind) || !isDesktopHtmlBrowserAvailable()) {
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
              <Globe />
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{missingReason}</TooltipContent>
      </Tooltip>
    )
  }

  const actionLabel = dirty
    ? t('htmlPreview.openInBrowserDirty', 'Open in browser (opens saved version)')
    : t('htmlPreview.openInBrowser', 'Open in browser')

  async function handleOpen() {
    const result = await openHtmlInBrowser({
      workspace,
      path: targetPath,
      displayPath: address,
      localPath: file.localPath,
      dirty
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
            'relative shrink-0',
            openError && 'text-destructive ring-1 ring-destructive/50 hover:text-destructive'
          )}
          onClick={() => void handleOpen()}
        >
          {openError ? <AlertCircle /> : <Globe />}
          {dirty && !openError && (
            <span
              aria-hidden
              className="pointer-events-none absolute top-0.5 right-0.5 size-1.5 rounded-full bg-status-attention"
            />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{actionLabel}</TooltipContent>
    </Tooltip>
  )
}
