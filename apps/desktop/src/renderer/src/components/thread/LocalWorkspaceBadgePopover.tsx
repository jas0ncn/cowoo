import type { Project, Thread } from '@cowoo/shared'
import { Check, Copy, ExternalLink, Folder, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export function LocalWorkspaceBadgePopover({
  project,
  thread
}: {
  readonly project: Project | null
  readonly thread: Thread
}) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const subpath = thread.localWorkspaceSubpath
  const rootPath = project?.repos[0]?.path
  const fullPath = rootPath && subpath ? `${rootPath}/${subpath}` : (subpath ?? '')

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  if (!subpath) return null

  const handleCopy = async () => {
    if (!fullPath) return
    try {
      await navigator.clipboard.writeText(fullPath)
      setCopied(true)
    } catch {
      // Ignore clipboard permission failure.
    }
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          title={fullPath}
          className="max-w-[200px] bg-brand-soft text-brand-text hover:bg-brand-soft/85 hover:text-brand-text"
        >
          <Folder className="size-3 shrink-0" />
          <span className="truncate font-mono">{subpath}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[292px] p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold text-foreground">
            {t('localWorkspace.popoverTitle', 'Thread working folder')}
          </h3>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/6 px-2 py-0.5 text-[10.5px] text-muted-foreground">
            <Lock className="size-2.5" />
            <span>{t('localWorkspace.lockedBadge', 'Locked')}</span>
          </span>
        </div>

        <div className="mt-2.5 rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed break-all text-foreground">
          {rootPath ? (
            <>
              <span className="text-muted-foreground">{rootPath}/</span>
              <span className="font-medium text-brand-text">{subpath}</span>
            </>
          ) : (
            subpath
          )}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
            {copied ? (
              <Check className="size-3 text-status-ready" />
            ) : (
              <Copy className="size-3 text-muted-foreground" />
            )}
            <span>
              {copied ? t('common.copied', 'Copied') : t('localWorkspace.copyPath', 'Copy path')}
            </span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!fullPath}
            onClick={() => fullPath && void window.cowooDesktop?.revealInFileManager?.(fullPath)}
          >
            <ExternalLink className="size-3 text-muted-foreground" />
            <span>{t('localWorkspace.openInFinder', 'Show in Finder')}</span>
          </Button>
        </div>

        <p className="mt-2.5 border-t border-border/70 pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
          {t(
            'localWorkspace.lockedDescription',
            'This folder is locked when the thread is created. Start a new thread and @-mention this one to continue in another folder.'
          )}
        </p>
      </PopoverContent>
    </Popover>
  )
}
