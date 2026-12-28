import { FileChatActions } from './FileChatActions'
import {
  displayWorkspacePath,
  THREAD_WORKSPACE_TREE_PREFIX,
  type FileLocation
} from '@cowoo/shared'
import { Check, Copy, MoreHorizontal, X } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { FileDefaultAppIconButton } from './FileDefaultAppIconButton'
import { FileExternalBrowserButton } from './FileExternalBrowserButton'
import { FileManagerRevealButton } from './FileManagerRevealButton'
import { FILE_TREE_CONTEXT_MENU_SLOT } from './FileTreeRowContextMenu'
import { WorkspaceFileTree } from './WorkspaceFileTree'
import type { BrowserWorkspace } from './use-workspace-file-request'

function isInsideFileTreeContextMenu(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(`[data-slot="${FILE_TREE_CONTEXT_MENU_SLOT}"]`) !== null
  )
}

export function FileAddressBar({
  file,
  workspace,
  displayName,
  attachmentId,
  hideCopyPath = false,
  hideShellActions = false,
  missing = false,
  dirty = false,
  children
}: {
  file: FileLocation
  workspace: BrowserWorkspace
  displayName?: string
  attachmentId?: string
  hideCopyPath?: boolean
  hideShellActions?: boolean
  missing?: boolean
  dirty?: boolean
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const relative = file.workspacePath
  const address = relative ? displayWorkspacePath(relative) : file.path
  const label = !relative && displayName ? displayName : address
  const navLabel = !relative && displayName ? displayName : address
  const parts = relative ? relative.split('/') : []
  const [directory, setDirectory] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [copied, setCopied] = useState<'idle' | 'ok' | 'error'>('idle')

  return (
    <header className="flex h-9 shrink-0 items-center gap-1 border-b border-border/60 px-2">
      <nav
        aria-label={navLabel}
        title={navLabel}
        className="scroll-fade-right flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap text-[13px] [scrollbar-width:none]"
      >
        {relative ? (
          parts.map((part, i) => {
            const path = parts.slice(0, i + 1).join('/')
            const crumb = part === THREAD_WORKSPACE_TREE_PREFIX ? t('files.threadWorkspace') : part
            return (
              <Fragment key={path}>
                {i > 0 && (
                  <span aria-hidden className="text-muted-foreground">
                    /
                  </span>
                )}
                {i === parts.length - 1 ? (
                  <span className="px-1 font-medium">{crumb}</span>
                ) : (
                  <Popover
                    open={directory === path}
                    onOpenChange={(open) => setDirectory(open ? path : null)}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="rounded px-1 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        {crumb}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      className="max-h-72 w-72 overflow-auto p-1"
                      onPointerDownOutside={(event) => {
                        if (isInsideFileTreeContextMenu(event.target)) event.preventDefault()
                      }}
                      onFocusOutside={(event) => {
                        if (isInsideFileTreeContextMenu(event.target)) event.preventDefault()
                      }}
                      onEscapeKeyDown={(event) => {
                        if (document.querySelector(`[data-slot="${FILE_TREE_CONTEXT_MENU_SLOT}"]`))
                          event.preventDefault()
                      }}
                      onClick={(e) => {
                        const target = e.target as HTMLElement
                        if (
                          target.closest('button[aria-expanded]') === null &&
                          !isInsideFileTreeContextMenu(target)
                        )
                          setDirectory(null)
                      }}
                    >
                      <WorkspaceFileTree
                        {...workspace}
                        path={path}
                        selected={relative}
                        onContextActionComplete={() => setDirectory(null)}
                      />
                    </PopoverContent>
                  </Popover>
                )}
              </Fragment>
            )
          })
        ) : (
          <span className="select-text px-1">{label}</span>
        )}
      </nav>
      {children}
      <FileChatActions file={file} workspace={workspace} missing={missing} />
      {(!hideShellActions || !hideCopyPath) && (
        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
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
            {!hideShellActions && (
              <div className="flex items-center gap-1 px-1">
                <FileExternalBrowserButton
                  file={file}
                  workspace={workspace}
                  address={address}
                  displayName={displayName}
                  missing={missing}
                  dirty={dirty}
                />
                <FileDefaultAppIconButton
                  file={file}
                  workspace={workspace}
                  address={navLabel}
                  displayName={displayName}
                  attachmentId={attachmentId}
                  missing={missing}
                />
                <FileManagerRevealButton
                  file={file}
                  workspace={workspace}
                  address={navLabel}
                  attachmentId={attachmentId}
                  missing={missing}
                />
              </div>
            )}
            {!hideCopyPath && (
              <Button
                variant="ghost"
                size="xs"
                className="w-full justify-start gap-2 px-2 text-xs"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(address)
                    setCopied('ok')
                    setTimeout(() => setCopied('idle'), 1200)
                  } catch {
                    setCopied('error')
                  }
                }}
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
          </PopoverContent>
        </Popover>
      )}
    </header>
  )
}
