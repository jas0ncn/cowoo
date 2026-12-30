import type { ProjectRepo, WorkspaceMode } from '@cowoo/shared'
import { Folder, FolderPlus, GitBranch, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useDropZoneState } from '@/lib/use-drop-zone-state'
import { ProjectRepoWebFallback } from './ProjectRepoWebFallback'
import type { useProjectFolders } from './use-project-folders'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'

interface ProjectRepoListProps {
  readonly workspaceMode: WorkspaceMode
  readonly repos: readonly ProjectRepo[]
  actions: ReturnType<typeof useProjectFolders>
  onRemoveRepo(path: string): void
}

export function ProjectRepoList({
  workspaceMode,
  repos,
  actions,
  onRemoveRepo
}: ProjectRepoListProps) {
  const { t } = useTranslation()
  const { active, handlers } = useDropZoneState((data) => void actions.add(data))
  const isLocal = workspaceMode === 'local'
  const label = isLocal
    ? t('project.folderLabel', 'Linked Folder')
    : t('project.reposLabel', 'Linked Git Repositories')
  const actionLabel = isLocal
    ? repos.length > 0
      ? t('project.replaceFolder', 'Replace Folder')
      : t('project.selectFolder', 'Select Folder')
    : t('project.addRepos', 'Add Repositories')

  const hint = isLocal
    ? repos.length
      ? t('project.dropReplace')
      : t('project.dropLink')
    : t('project.dropGit')
  const Icon = isLocal ? FolderPlus : GitBranch
  return (
    <FormField
      label={label}
      action={
        <Button
          variant="secondary"
          size="xs"
          disabled={actions.busy}
          onClick={() => void actions.add()}
        >
          <FolderPlus className="size-3.5" />
          {actionLabel}
        </Button>
      }
    >
      <div
        {...handlers}
        aria-busy={actions.busy}
        className={cn(
          'relative min-w-0 rounded-xl border border-dashed transition-colors',
          repos.length ? 'border-transparent' : 'hover:border-foreground/40',
          actions.feedback?.level === 'error' && 'border-destructive/50',
          active && 'border-primary bg-brand-soft'
        )}
      >
        {!repos.length ? (
          <button
            type="button"
            disabled={actions.busy}
            onClick={() => void actions.add()}
            className="flex w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl px-3 py-5 text-xs focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Icon className="size-5 text-brand-text" />
            <span>
              {actions.busy
                ? t('common.loading')
                : active
                  ? hint
                  : t(isLocal ? 'project.dragLocal' : 'project.dragGit')}
            </span>
            <span className="text-muted-foreground">
              {t(isLocal ? 'project.emptyLocalFolder' : 'project.emptyWorktreeRepos')}
            </span>
          </button>
        ) : (
          <>
            <ul
              className={cn(
                'max-h-44 space-y-1.5 overflow-y-auto pr-0.5',
                isLocal && active && 'opacity-0'
              )}
            >
              {repos.map((repo) => (
                <li
                  key={repo.path}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {repo.isGit ? (
                      <GitBranch className="size-3.5 shrink-0 text-status-ready" />
                    ) : (
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {repo.name}
                        </span>
                        <Badge variant={repo.isGit ? 'brand' : 'neutral'}>
                          {repo.isGit ? 'Git' : t('project.folderLabel')}
                        </Badge>
                      </div>
                      <div className="select-text truncate font-mono text-[11px] text-muted-foreground">
                        {repo.path}
                      </div>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    disabled={actions.busy}
                    onClick={() => onRemoveRepo(repo.path)}
                    aria-label={t('project.removeFolder', 'Remove folder')}
                  >
                    <X className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
            {(!isLocal || active) && (
              <div
                className={cn(
                  'pointer-events-none rounded-xl py-2 text-center text-xs text-muted-foreground',
                  active && 'text-brand-text',
                  isLocal && 'absolute inset-0 grid place-items-center'
                )}
              >
                {active ? hint : t('project.dragMore')}
              </div>
            )}
          </>
        )}
      </div>
      {actions.feedback && (
        <p
          role="alert"
          className={cn(
            'break-words text-xs',
            actions.feedback.level === 'error'
              ? 'text-destructive'
              : actions.feedback.level === 'warning'
                ? 'text-status-attention'
                : 'text-muted-foreground'
          )}
        >
          {actions.feedback.message}
        </p>
      )}
      {window.cowooDesktop?.isWebMode && (
        <ProjectRepoWebFallback key={workspaceMode} actions={actions} />
      )}
    </FormField>
  )
}
