import type { GitDiffFile, ThreadGitDiffResponse } from '@cowoo/shared'
import { FileDiff, GitBranch, Loader2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { daemonFetch } from '@/lib/daemon-client'
import { EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { GitDiffPatchView, statusColorClass, statusShortCode } from './GitDiffPatchView'

interface GitDiffDrawerProps {
  readonly open: boolean
  readonly projectId: string | null
  readonly threadId: string | null
}

interface SelectedFileRef {
  readonly repoName: string
  readonly path: string
}

function findSelectedFile(
  diff: ThreadGitDiffResponse | null,
  selected: SelectedFileRef | null
): { repoName: string; file: GitDiffFile } | null {
  if (!diff) return null
  if (selected) {
    const repo = diff.repos.find((r) => r.repoName === selected.repoName)
    const file = repo?.files.find((f) => f.path === selected.path)
    if (repo && file) return { repoName: repo.repoName, file }
  }
  for (const repo of diff.repos) {
    if (repo.files.length > 0 && repo.files[0]) {
      return { repoName: repo.repoName, file: repo.files[0] }
    }
  }
  return null
}

export function GitDiffDrawer({ projectId, threadId, open }: GitDiffDrawerProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const thread = useWorkspaceStore((s) => {
    if (!projectId || !threadId) return null
    const list = s.threadsByProject[projectId] ?? EMPTY_THREADS
    return list.find((item) => item.id === threadId) ?? null
  })

  const [state, setState] = useState<{
    diff: ThreadGitDiffResponse | null
    loading: boolean
    error: string | null
  }>({ diff: null, loading: false, error: null })
  const [selected, setSelected] = useState<SelectedFileRef | null>(null)
  const requestSeqRef = useRef(0)

  const refreshDiff = useCallback(async () => {
    if (!daemon || !threadId) return
    const seq = ++requestSeqRef.current
    setState((prev) => ({ ...prev, loading: true, error: null }))
    try {
      const next = await daemonFetch<ThreadGitDiffResponse>(daemon, `/api/threads/${threadId}/diff`)
      if (seq === requestSeqRef.current) {
        setState({ diff: next, loading: false, error: null })
      }
    } catch (err) {
      if (seq === requestSeqRef.current) {
        setState((prev) => ({
          ...prev,
          loading: false,
          error: err instanceof Error ? err.message : String(err)
        }))
      }
    }
  }, [daemon, threadId])

  useEffect(() => {
    setSelected(null)
    setState({ diff: null, loading: false, error: null })
  }, [threadId])

  useEffect(() => {
    if (!open || !threadId) return
    void refreshDiff()
  }, [open, threadId, thread?.status, thread?.workspaceMode, thread?.worktrees.length, refreshDiff])

  const { diff, loading, error } = state
  const activeSelection = useMemo(() => findSelectedFile(diff, selected), [diff, selected])

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="flex items-center gap-2">
          <FileDiff className="size-3.5 text-muted-foreground" />
          <span className="text-[13px] font-semibold text-foreground">
            {t('diff.title', 'Git Changes')}
          </span>
          {diff && <Badge variant="neutral">{diff.totalFiles}</Badge>}
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => void refreshDiff()}
            disabled={loading}
            aria-label={t('diff.refresh', 'Refresh diff')}
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {error && (
        <div className="border-b border-border bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
          {error}
        </div>
      )}

      {loading && !diff ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          <span>{t('diff.loading', 'Scanning repositories...')}</span>
        </div>
      ) : !diff || diff.totalFiles === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <FileDiff className="size-7 text-muted-foreground/50" />
          <p className="text-[13px] font-medium text-foreground">
            {t('diff.cleanTitle', 'Working tree is clean')}
          </p>
          <p className="text-[12px] text-muted-foreground">
            {t(
              'diff.cleanDescription',
              'Modified, added, and untracked files in this thread workspace will appear here.'
            )}
          </p>
        </div>
      ) : (
        <>
          <div className="max-h-52 shrink-0 overflow-y-auto border-b border-border bg-secondary/20">
            {diff.repos.map((repo) => (
              <div key={repo.repoName} className="border-b border-border/60 last:border-b-0">
                <div className="flex items-center justify-between gap-2 bg-secondary/40 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                  <span className="truncate text-foreground">{repo.repoName}</span>
                  {repo.branch && (
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px]">
                      <GitBranch className="size-3" />
                      {repo.branch}
                    </span>
                  )}
                </div>
                {repo.files.map((file) => {
                  const isActive =
                    activeSelection?.repoName === repo.repoName &&
                    activeSelection.file.path === file.path
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelected({ repoName: repo.repoName, path: file.path })}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] transition',
                        isActive
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            'w-3 shrink-0 font-mono text-[11px] font-semibold',
                            statusColorClass(file.status)
                          )}
                        >
                          {statusShortCode(file.status)}
                        </span>
                        <span className="truncate font-mono text-[11.5px]">{file.path}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-mono text-[10.5px]">
                        {file.additions > 0 && (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            +{file.additions}
                          </span>
                        )}
                        {file.deletions > 0 && (
                          <span className="text-rose-600 dark:text-rose-400">
                            -{file.deletions}
                          </span>
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
            ))}
          </div>

          {activeSelection && (
            <GitDiffPatchView repoName={activeSelection.repoName} file={activeSelection.file} />
          )}
        </>
      )}
    </div>
  )
}
