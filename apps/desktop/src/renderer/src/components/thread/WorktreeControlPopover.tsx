import type { Project, Thread } from '@cowoo/shared'
import { ChevronDown, GitBranch, Loader2, Lock, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { WorktreeRepoSelector } from './WorktreeRepoSelector'

interface WorktreeControlPopoverProps {
  readonly project: Project | null
  readonly thread: Thread
  readonly readOnly?: boolean
}

export function WorktreeControlPopover({
  project,
  thread,
  readOnly = false
}: WorktreeControlPopoverProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const upsertThread = useWorkspaceStore((s) => s.upsertThread)

  const [open, setOpen] = useState(false)
  const [selectedRepos, setSelectedRepos] = useState<string[]>([])
  const [branchName, setBranchName] = useState('')
  const [request, setRequest] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null
  })
  const { busy, error } = request

  const repos = project?.repos ?? []
  const hasGitRepos = repos.some((repo) => repo.isGit)
  const isIsolated = thread.workspaceMode === 'worktree' && thread.worktrees.length > 0

  useEffect(() => {
    if (!open || !project) {
      return
    }
    const defaults =
      thread.worktrees.length > 0
        ? thread.worktrees.map((wt) => wt.repoName)
        : project.repos.filter((repo) => repo.isGit).map((repo) => repo.name)
    setSelectedRepos(defaults)
    setBranchName('')
    setRequest((prev) => (prev.error ? { ...prev, error: null } : prev))
  }, [open, project, thread.id, thread.worktrees])

  const toggleRepo = (name: string) => {
    setSelectedRepos((prev) =>
      prev.includes(name) ? prev.filter((item) => item !== name) : [...prev, name]
    )
  }

  const handleProvision = async () => {
    const branch = branchName.trim()
    if (!daemon || selectedRepos.length === 0 || !branch) {
      return
    }
    setRequest({ busy: true, error: null })
    try {
      const payload = { repos: selectedRepos, branchName: branch }
      const { thread: updated } = await daemonFetch<{ thread: Thread }>(
        daemon,
        `/api/threads/${thread.id}/worktrees`,
        { method: 'POST', body: JSON.stringify(payload) }
      )
      upsertThread(updated)
      setRequest({ busy: false, error: null })
      setOpen(false)
    } catch (err) {
      setRequest({ busy: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const handleRemove = async () => {
    if (!daemon) {
      return
    }
    setRequest({ busy: true, error: null })
    try {
      const { thread: updated } = await daemonFetch<{ thread: Thread }>(
        daemon,
        `/api/threads/${thread.id}/worktrees`,
        { method: 'DELETE' }
      )
      upsertThread(updated)
      setRequest({ busy: false, error: null })
      setOpen(false)
    } catch (err) {
      setRequest({ busy: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const triggerLabel = isIsolated
    ? t('worktree.modeWorktreeCount', {
        count: thread.worktrees.length,
        defaultValue: 'worktree ({{count}})'
      })
    : thread.workspaceMode === 'worktree'
      ? t('worktree.modeWorktreePending', 'worktree (0)')
      : t('worktree.modeLocal', 'local')

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          data-active={isIsolated}
          className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text data-[state=open]:bg-accent"
        >
          {readOnly ? <Lock className="size-3" /> : <GitBranch className="size-3" />}
          <span>{triggerLabel}</span>
          <ChevronDown className="size-2.5 opacity-60" />
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-80 space-y-4">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-foreground">
              {t('worktree.title', 'Thread Workspace Isolation')}
            </h3>
            <Badge variant={isIsolated ? 'brand' : 'neutral'}>
              {isIsolated ? t('project.modeWorktree', 'Worktree') : t('project.modeLocal', 'Local')}
            </Badge>
          </div>
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            {t(
              'worktree.description',
              'Isolate selected Git repositories in per-thread worktrees. Untouched repos are never mounted writable.'
            )}
          </p>
        </div>

        {readOnly ? (
          <div className="space-y-3">
            {thread.worktrees.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-border bg-secondary/40 p-2.5">
                <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('worktree.activeMounts', 'Active Worktrees')}
                </div>
                {thread.worktrees.map((wt) => (
                  <div
                    key={wt.repoName}
                    className="flex items-center justify-between gap-2 text-[12px]"
                  >
                    <span className="truncate font-medium text-foreground">{wt.repoName}</span>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {wt.branch}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <p className="rounded-lg border border-border bg-muted/40 px-2.5 py-2 text-[12px] leading-relaxed text-muted-foreground">
              {t(
                'worktree.archivedReadOnlyHint',
                'This thread is archived. Worktrees are preserved on disk and locked in read-only mode. Unarchive to modify.'
              )}
            </p>
          </div>
        ) : (
          <>
            <WorktreeRepoSelector
              repos={repos}
              activeWorktrees={thread.worktrees}
              selectedRepos={selectedRepos}
              busy={busy}
              onToggleRepo={toggleRepo}
            />

            {hasGitRepos && (
              <FormField
                htmlFor="worktree-branch-slug"
                label={t('worktree.branchLabel', 'Branch Name')}
              >
                <Input
                  id="worktree-branch-slug"
                  value={branchName}
                  onChange={(event) => setBranchName(event.target.value)}
                  maxLength={120}
                  placeholder={t('worktree.branchPlaceholder', 'cowoo/feature-slug')}
                  disabled={busy}
                />
              </FormField>
            )}

            {error && (
              <p className="rounded-md bg-destructive/10 px-2.5 py-1.5 text-[12px] text-destructive">
                {error}
              </p>
            )}

            <div className="flex flex-col gap-2">
              {hasGitRepos && (
                <Button
                  size="sm"
                  onClick={() => void handleProvision()}
                  disabled={busy || selectedRepos.length === 0 || !branchName.trim()}
                  className="w-full"
                >
                  {busy && <Loader2 className="size-3.5 animate-spin" />}
                  {isIsolated
                    ? t('worktree.updateButton', 'Update Worktrees')
                    : t('worktree.provisionButton', 'Provision Worktrees')}
                </Button>
              )}
              {thread.workspaceMode === 'worktree' && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void handleRemove()}
                  disabled={busy}
                  className="w-full text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                  {t('worktree.switchToLocal', 'Switch to Local & Remove Worktrees')}
                </Button>
              )}
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}
