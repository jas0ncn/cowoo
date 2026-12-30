import type { ResolvedProjectFolder } from '@cowoo/shared'
import { FolderOpen, Loader2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useDropZoneState } from '@/lib/use-drop-zone-state'

export function ThreadDirectoryDropzone({
  folder,
  candidates,
  error,
  busy,
  spinner,
  choose,
  clear,
  select,
  project
}: {
  folder?: ResolvedProjectFolder
  candidates?: ResolvedProjectFolder[]
  error?: string
  busy: boolean
  spinner: boolean
  choose(data?: DataTransfer): void
  clear(): void
  select(folder: ResolvedProjectFolder): void
  project: string
}) {
  const { t } = useTranslation()
  const { active, handlers } = useDropZoneState(choose)
  return (
    <div className="mt-4 min-w-0 space-y-2">
      <div
        {...handlers}
        aria-busy={busy}
        className={cn(
          'relative rounded-xl border transition-colors',
          !folder && 'border-dashed hover:border-foreground/40',
          error && 'border-destructive/50',
          active && 'border-primary bg-brand-soft'
        )}
      >
        {spinner ? (
          <div role="status" className="flex min-h-24 items-center justify-center gap-2 text-xs">
            <Loader2 className="size-4 animate-spin" />
            {t('common.loading')}
          </div>
        ) : folder ? (
          <>
            <div className={cn('flex items-center gap-2 p-3', active && 'opacity-0')}>
              <FolderOpen className="size-5 shrink-0 text-brand-text" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs" title={folder.subpath || project}>
                  {folder.subpath || project}
                </div>
                {folder.isProjectRoot && (
                  <span className="rounded bg-brand-soft px-1 text-[11px] text-brand-text">
                    {t('localWorkspace.root')}
                  </span>
                )}
                <div
                  className="select-text truncate font-mono text-[11px] text-muted-foreground"
                  title={folder.absolutePath}
                >
                  {folder.absolutePath}
                </div>
              </div>
              <Button size="xs" variant="secondary" disabled={busy} onClick={() => choose()}>
                {t('localWorkspace.again')}
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={busy}
                aria-label={t('project.removeFolder')}
                onClick={clear}
              >
                <X className="size-4" />
              </Button>
            </div>
            {active && (
              <div className="pointer-events-none absolute inset-0 grid place-items-center rounded-xl px-3 text-center text-xs text-brand-text">
                {t('localWorkspace.dropReplace')}
              </div>
            )}
          </>
        ) : (
          <button
            type="button"
            disabled={busy}
            className="flex min-h-[136px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl px-3 text-xs focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => choose()}
          >
            <FolderOpen className="size-6 text-brand-text" />
            <span className="font-medium">
              {active ? t('localWorkspace.dropSelect') : t('localWorkspace.drop')}
            </span>
            <span className="max-w-full truncate text-muted-foreground">
              {t('localWorkspace.only', { project })}
            </span>
          </button>
        )}
      </div>
      {candidates && (
        <div className="max-h-44 overflow-y-auto text-xs">
          <p className="mb-1 text-muted-foreground">
            {t('localWorkspace.matches', { count: candidates.length })}
          </p>
          {candidates.map((c) => (
            <button
              disabled={busy}
              key={c.absolutePath}
              className="block w-full truncate rounded-md p-2 text-left font-mono hover:bg-accent"
              title={c.absolutePath}
              onClick={() => select(c)}
            >
              {c.subpath || c.displayName}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
