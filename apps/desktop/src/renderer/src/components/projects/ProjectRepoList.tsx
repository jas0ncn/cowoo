import type { ProjectRepo, WorkspaceMode } from '@cowoo/shared'
import { Folder, FolderPlus, GitBranch, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'

interface ProjectRepoListProps {
  readonly workspaceMode: WorkspaceMode
  readonly repos: readonly ProjectRepo[]
  onAddFolderPaths(paths: string[]): Promise<boolean>
  onRemoveRepo(path: string): void
}

export function ProjectRepoList({
  workspaceMode,
  repos,
  onAddFolderPaths,
  onRemoveRepo
}: ProjectRepoListProps) {
  const { t } = useTranslation()
  const [folderPath, setFolderPath] = useState('')
  const [addingPath, setAddingPath] = useState(false)
  const canPickFolders = typeof window.cowooDesktop?.pickFolders === 'function'
  const isLocal = workspaceMode === 'local'
  const label = isLocal
    ? t('project.folderLabel', 'Linked Folder')
    : t('project.reposLabel', 'Linked Git Repositories')
  const actionLabel = isLocal
    ? repos.length > 0
      ? t('project.replaceFolder', 'Replace Folder')
      : t('project.selectFolder', 'Select Folder')
    : t('project.addRepos', 'Add Repositories')
  const emptyText = isLocal
    ? t('project.emptyLocalFolder', 'Select a project folder (optional)')
    : t(
        'project.emptyWorktreeRepos',
        'Link Git repositories (every folder must be a Git repository)'
      )

  const handlePickFolders = async () => {
    const paths = await window.cowooDesktop?.pickFolders?.({ multiple: !isLocal })
    if (paths?.length) await onAddFolderPaths(paths)
  }

  const handleAddPath = async () => {
    const path = folderPath.trim()
    if (!path || addingPath) return
    setAddingPath(true)
    try {
      if (await onAddFolderPaths([path])) setFolderPath('')
    } finally {
      setAddingPath(false)
    }
  }
  const folderPathLabel = t('project.folderPathPlaceholder', 'Enter an absolute folder path')

  return (
    <FormField
      label={label}
      action={
        canPickFolders && (
          <Button variant="secondary" size="xs" onClick={() => void handlePickFolders()}>
            <FolderPlus className="size-3.5" />
            {actionLabel}
          </Button>
        )
      }
    >
      {!canPickFolders && (
        <div className="flex items-center gap-2">
          <Input
            aria-label={folderPathLabel}
            placeholder={folderPathLabel}
            value={folderPath}
            disabled={addingPath}
            onChange={(event) => setFolderPath(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              void handleAddPath()
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!folderPath.trim() || addingPath}
            onClick={() => void handleAddPath()}
          >
            {t('project.addFolderPath', 'Add folder')}
          </Button>
        </div>
      )}
      {repos.length === 0 ? (
        canPickFolders && (
          <button
            type="button"
            onClick={() => void handlePickFolders()}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border py-6 text-xs text-muted-foreground transition hover:border-foreground/30 hover:text-foreground"
          >
            <FolderPlus className="size-4 text-brand-text" />
            <span>{emptyText}</span>
          </button>
        )
      ) : (
        <ul className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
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
                      {repo.isGit ? 'Git' : 'Folder'}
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
                onClick={() => onRemoveRepo(repo.path)}
                aria-label={t('project.removeFolder', 'Remove folder')}
              >
                <X className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </FormField>
  )
}
