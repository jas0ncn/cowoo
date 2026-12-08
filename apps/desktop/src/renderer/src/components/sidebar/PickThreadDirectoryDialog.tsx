import type { Project, ProjectSubdirectoriesResponse, ProjectSubdirectory } from '@cowoo/shared'
import { Check, Folder, FolderOpen, Loader2, Search } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export function PickThreadDirectoryDialog({
  project,
  open,
  onOpenChange
}: {
  readonly project: Project
  readonly open: boolean
  onOpenChange(open: boolean): void
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const createThread = useWorkspaceStore((s) => s.createThread)
  const rootRepo = project.repos[0]

  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [subdirs, setSubdirs] = useState<ProjectSubdirectory[]>([])
  const [selectedSubpath, setSelectedSubpath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !daemon) return
    let cancelled = false
    setQuery('')
    setSelectedSubpath(null)
    setError(null)
    setLoading(true)
    void daemonFetch<ProjectSubdirectoriesResponse>(
      daemon,
      `/api/projects/${encodeURIComponent(project.id)}/subdirectories`
    )
      .then((res) => {
        if (!cancelled) setSubdirs(res.subdirectories)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, daemon, project.id])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return subdirs
    return subdirs.filter((item) => item.subpath.toLowerCase().includes(q))
  }, [subdirs, query])

  const submitPath = async (targetPath: string) => {
    setSubmitting(true)
    setError(null)
    try {
      await createThread(project.id, undefined, undefined, { mode: 'existing', path: targetPath })
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const handleBrowseSystem = async () => {
    const picked =
      (await window.cowooDesktop?.pickFolders({
        multiple: false,
        ...(rootRepo?.path ? { defaultPath: rootRepo.path } : {})
      })) ?? []
    if (!picked[0]) return
    await submitPath(picked[0])
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next)
      }}
    >
      <DialogContent className="max-w-[460px]">
        <DialogTitle>{t('localWorkspace.pickDialogTitle', 'Choose project folder')}</DialogTitle>
        <DialogDescription className="mt-1">
          {t('localWorkspace.pickDialogDescription', {
            project: rootRepo?.name ?? project.name,
            defaultValue: 'Choose an existing folder inside {{project}} for the new thread.'
          })}
        </DialogDescription>

        <div className="mt-3.5 flex h-[34px] items-center gap-2 rounded-lg border border-input bg-muted/40 px-2.5 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('localWorkspace.searchPlaceholder', 'Search folders in project')}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground placeholder:text-muted-foreground outline-none"
          />
        </div>

        <div className="mt-2.5 max-h-60 overflow-y-auto rounded-lg border border-border/70 bg-background/50 p-1">
          {loading ? (
            <div className="flex items-center justify-center gap-1.5 py-8 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t('common.loading', 'Loading')}</span>
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-7 text-center text-xs text-muted-foreground">
              {t(
                'localWorkspace.noSubdirectories',
                'No matching subfolders found in this project.'
              )}
            </p>
          ) : (
            <ul className="space-y-0.5">
              {filtered.map((item) => {
                const selected = selectedSubpath === item.subpath
                const parts = item.subpath.split('/')
                return (
                  <li key={item.subpath}>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setSelectedSubpath(item.subpath)}
                      onDoubleClick={() => void submitPath(item.subpath)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition-colors',
                        selected
                          ? 'bg-brand-soft font-medium text-brand-text'
                          : 'text-foreground hover:bg-accent'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-mono">
                        {selected ? (
                          <FolderOpen className="size-3.5 shrink-0 text-brand-text" />
                        ) : (
                          <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate">
                          {parts.map((seg, idx) => (
                            <Fragment key={`${seg}-${idx}`}>
                              {idx > 0 && <span className="mx-0.5 opacity-35">/</span>}
                              <span>{seg}</span>
                            </Fragment>
                          ))}
                        </span>
                      </span>
                      {selected ? (
                        <Check className="size-3.5 shrink-0 text-brand-text" />
                      ) : (
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {t('localWorkspace.itemCount', {
                            count: item.itemCount,
                            defaultValue: '{{count}} items'
                          })}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="mt-2.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
          >
            {error}
          </p>
        )}

        <DialogFooter className="mt-4 justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => void handleBrowseSystem()}
          >
            <FolderOpen className="size-3.5 text-muted-foreground" />
            <span>{t('localWorkspace.browseSystemPicker', 'Browse in system picker')}</span>
          </Button>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              disabled={submitting || !selectedSubpath}
              onClick={() => selectedSubpath && void submitPath(selectedSubpath)}
            >
              {submitting && <Loader2 className="size-3.5 animate-spin" />}
              {t('localWorkspace.createThreadButton', 'New thread')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
