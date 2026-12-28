import type { FileLocation } from '@cowoo/shared'
import { Check, Copy, MoreHorizontal, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { canOpenFileInDefaultApp, FileDefaultAppIconButton } from './FileDefaultAppIconButton'
import {
  canOpenFileInExternalBrowser,
  FileExternalBrowserButton
} from './FileExternalBrowserButton'
import { FileManagerRevealButton } from './FileManagerRevealButton'
import { isDesktopFileManagerAvailable } from './file-manager-labels'
import type { BrowserWorkspace } from './use-workspace-file-request'

const COPY_CLOSE_DELAY_MS = 600

export interface FileOverflowMenuProps {
  readonly file: FileLocation
  readonly workspace: BrowserWorkspace
  readonly address: string
  readonly navLabel: string
  readonly displayName?: string
  readonly attachmentId?: string
  readonly hideCopyPath?: boolean
  readonly hideShellActions?: boolean
  readonly missing?: boolean
  readonly dirty?: boolean
}

export function hasVisibleFileShellActions({
  file,
  workspace,
  displayName,
  attachmentId,
  hideShellActions = false
}: Pick<
  FileOverflowMenuProps,
  'file' | 'workspace' | 'displayName' | 'attachmentId' | 'hideShellActions'
>): boolean {
  if (hideShellActions) return false
  return (
    canOpenFileInExternalBrowser(file, displayName) ||
    canOpenFileInDefaultApp(file, workspace, displayName, attachmentId) ||
    isDesktopFileManagerAvailable()
  )
}

export function FileOverflowMenuItems({
  file,
  workspace,
  address,
  navLabel,
  displayName,
  attachmentId,
  hideCopyPath = false,
  hideShellActions = false,
  missing = false,
  dirty = false,
  copied,
  onCopyPath,
  onActionSuccess
}: FileOverflowMenuProps & {
  readonly copied: 'idle' | 'ok' | 'error'
  readonly onCopyPath: () => void
  readonly onActionSuccess: () => void
}) {
  const { t } = useTranslation()

  return (
    <>
      {!hideShellActions && (
        <>
          <FileExternalBrowserButton
            file={file}
            workspace={workspace}
            address={address}
            displayName={displayName}
            missing={missing}
            dirty={dirty}
            onActionSuccess={onActionSuccess}
          />
          <FileDefaultAppIconButton
            file={file}
            workspace={workspace}
            address={navLabel}
            displayName={displayName}
            attachmentId={attachmentId}
            missing={missing}
            onActionSuccess={onActionSuccess}
          />
          <FileManagerRevealButton
            file={file}
            workspace={workspace}
            address={navLabel}
            attachmentId={attachmentId}
            missing={missing}
            onActionSuccess={onActionSuccess}
          />
        </>
      )}
      {!hideCopyPath && (
        <Button
          variant="ghost"
          size="xs"
          className="w-full justify-start gap-2 px-2 text-xs"
          onClick={onCopyPath}
        >
          {copied === 'ok' ? (
            <Check className="size-3.5 text-status-ready" />
          ) : copied === 'error' ? (
            <X className="size-3.5 text-destructive" />
          ) : (
            <Copy className="size-3.5" />
          )}
          <span>{t('files.copyPath')}</span>
        </Button>
      )}
    </>
  )
}

export function FileOverflowMenu(props: FileOverflowMenuProps) {
  const { t } = useTranslation()
  const [moreOpen, setMoreOpen] = useState(false)
  const [copied, setCopied] = useState<'idle' | 'ok' | 'error'>('idle')
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function clearCopyTimer() {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }

  useEffect(() => clearCopyTimer, [])

  const hasShellActions = hasVisibleFileShellActions(props)
  if (!hasShellActions && props.hideCopyPath) {
    return null
  }

  function handleOpenChange(open: boolean) {
    setMoreOpen(open)
    if (!open) {
      clearCopyTimer()
      setCopied('idle')
    }
  }

  function closeMenu() {
    clearCopyTimer()
    setCopied('idle')
    setMoreOpen(false)
  }

  async function handleCopyPath() {
    try {
      await navigator.clipboard.writeText(props.address)
      clearCopyTimer()
      setCopied('ok')
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null
        setCopied('idle')
        setMoreOpen(false)
      }, COPY_CLOSE_DELAY_MS)
    } catch {
      clearCopyTimer()
      setCopied('error')
    }
  }

  return (
    <Popover open={moreOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          title={t('studio.moreActions')}
          aria-label={t('studio.moreActions')}
          data-file-more-actions
        >
          <MoreHorizontal />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-auto min-w-44 flex-col gap-0.5 p-1">
        <FileOverflowMenuItems
          {...props}
          copied={copied}
          onCopyPath={() => void handleCopyPath()}
          onActionSuccess={closeMenu}
        />
      </PopoverContent>
    </Popover>
  )
}
