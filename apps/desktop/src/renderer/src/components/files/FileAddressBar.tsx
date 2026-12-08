import { displayWorkspacePath } from '@cowoo/shared'
import { Check, Copy, X } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FileLocation } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { WorkspaceFileTree } from './WorkspaceFileTree'
import type { BrowserWorkspace } from './use-workspace-file-request'

export function FileAddressBar({
  file,
  workspace,
  displayName,
  children
}: {
  file: FileLocation
  workspace: BrowserWorkspace
  displayName?: string
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const relative = file.workspacePath
  const address = relative ? displayWorkspacePath(relative) : file.path
  const label = !relative && displayName ? displayName : address
  const parts = relative ? address.split('/') : []
  const [directory, setDirectory] = useState<string | null>(null)
  const [copied, setCopied] = useState<'idle' | 'ok' | 'error'>('idle')
  return (
    <header className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
      <nav
        aria-label={address}
        title={address}
        className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap text-[13px] [scrollbar-width:none]"
      >
        {relative ? (
          parts.map((part, i) => {
            const path = parts.slice(1, i + 1).join('/')
            return (
              <Fragment key={path}>
                {i > 0 && (
                  <span aria-hidden className="text-muted-foreground">
                    /
                  </span>
                )}
                {i === parts.length - 1 ? (
                  <span className="px-1 font-medium">{part}</span>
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
                        {part}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      className="max-h-72 w-72 overflow-auto p-1"
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('button[aria-expanded]') === null)
                          setDirectory(null)
                      }}
                    >
                      <WorkspaceFileTree {...workspace} path={path} selected={relative} />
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
      <Button
        variant="ghost"
        size="icon-sm"
        title={t('files.copyPath')}
        aria-label={t('files.copyPath')}
        onBlur={() => setCopied('idle')}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(address)
            setCopied('ok')
          } catch {
            setCopied('error')
          }
        }}
      >
        {copied === 'ok' ? <Check /> : copied === 'error' ? <X /> : <Copy />}
      </Button>
    </header>
  )
}
