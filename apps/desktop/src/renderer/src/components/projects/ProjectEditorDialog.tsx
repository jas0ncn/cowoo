import type { CreateProjectResult, Project, ProjectRepo, WorkspaceMode } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { useUiShellStore, type ProjectEditorTarget } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ProjectConnectorDisclosure } from './ProjectConnectorDisclosure'
import { ProjectLeadSetup } from './ProjectLeadSetup'
import { ProjectModePicker } from './ProjectModePicker'
import { ProjectRepoList } from './ProjectRepoList'

function ProjectEditorBody({
  target,
  initialProject
}: {
  readonly target: ProjectEditorTarget
  readonly initialProject: Project | null
}) {
  const { t } = useTranslation()
  const closeProjectEditor = useUiShellStore((s) => s.closeProjectEditor)
  const createProject = useWorkspaceStore((s) => s.createProject)
  const updateProject = useWorkspaceStore((s) => s.updateProject)

  const [name, setName] = useState(initialProject?.name ?? '')
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(
    initialProject?.defaultWorkspaceMode ?? 'local'
  )
  const [repos, setRepos] = useState<ProjectRepo[]>(initialProject?.repos ?? [])
  const [created, setCreated] = useState<CreateProjectResult | null>(null)
  const [submit, setSubmit] = useState<{ submitting: boolean; error: string | null }>({
    submitting: false,
    error: null
  })
  const { submitting, error } = submit
  const setError = (next: string | null) => setSubmit((prev) => ({ ...prev, error: next }))

  const gitError = t(
    'project.worktreeRequiresGit',
    'Worktree mode requires every folder to be a Git repository.'
  )

  const handleAddFolders = async () => {
    const multiple = workspaceMode === 'worktree'
    const picked = (await window.cowooDesktop?.pickFolders?.({ multiple })) ?? []
    const daemon = useWorkspaceStore.getState().daemon
    if (picked.length === 0 || !daemon) return
    const existingSet = new Set(repos.map((r) => r.path))
    const nextPaths = multiple
      ? [...repos.map((r) => r.path), ...picked.filter((p) => !existingSet.has(p))]
      : [picked[0]!]
    try {
      setError(null)
      const res = await daemonFetch<{ repos: ProjectRepo[] }>(
        daemon,
        '/api/projects/inspect-paths',
        { method: 'POST', body: JSON.stringify({ paths: nextPaths }) }
      )
      if (workspaceMode === 'worktree' && res.repos.some((repo) => !repo.isGit)) {
        setRepos(res.repos.filter((repo) => repo.isGit))
        setError(gitError)
        return
      }
      setRepos(multiple ? res.repos : res.repos.slice(0, 1))
      if (!name.trim() && res.repos[0]) setName(res.repos[0].name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSubmit = async () => {
    const trimmedName = name.trim()
    if (!trimmedName || submitting) return
    setSubmit({ submitting: true, error: null })
    try {
      const repoPaths = repos.map((item) => item.path)
      if (target.mode === 'create') {
        const intro = t(
          'project.managerIntro',
          'I’m your project lead. Mention me in any project thread whenever you need help managing it.'
        )
        const result = await createProject({
          name: trimmedName,
          repoPaths,
          defaultWorkspaceMode: workspaceMode,
          onboarding: {
            emptyWelcome: `${intro} ${t('project.managerEmpty', 'What would you like to do first?')}`,
            reviewWelcome: `${intro} ${t('project.managerReview', 'When you’re ready, I can review the linked folders and propose a starter team.')}`
          }
        })
        setCreated(result)
        return
      } else {
        await updateProject(target.projectId, {
          name: trimmedName,
          repoPaths,
          defaultWorkspaceMode: workspaceMode
        })
      }
      closeProjectEditor()
    } catch (err) {
      setSubmit({
        submitting: false,
        error:
          err instanceof DaemonRequestError && err.status === 409
            ? t(
                'project.duplicate',
                'A project with this name and these linked folders already exists.'
              )
            : err instanceof Error
              ? err.message
              : String(err)
      })
    }
  }

  const handleModeChange = (mode: WorkspaceMode) => {
    setWorkspaceMode(mode)
    setError(null)
    if (mode === 'local') setRepos((prev) => prev.slice(0, 1))
    else if (repos.some((repo) => !repo.isGit)) setError(gitError)
  }

  if (created) return <ProjectLeadSetup created={created} onClose={closeProjectEditor} />

  const invalidWorktree = workspaceMode === 'worktree' && repos.some((repo) => !repo.isGit)
  const isEdit = target.mode === 'edit'

  return (
    <DialogContent
      showClose={!submitting}
      onEscapeKeyDown={(event) => {
        if (submitting) event.preventDefault()
      }}
      onInteractOutside={(event) => {
        if (submitting) event.preventDefault()
      }}
      className={cn(
        'w-[calc(100%-2rem)] max-h-[calc(100%-2rem)] overflow-y-auto',
        isEdit ? 'max-w-lg' : 'max-w-xl p-6'
      )}
    >
      <DialogHeader>
        <DialogTitle>
          {isEdit
            ? t('project.editTitle', 'Edit Project')
            : t('project.createTitle', 'Create Project')}
        </DialogTitle>
        <DialogDescription>
          {t(
            'project.editorDescription',
            'Configure the project name, default workspace mode, and linked local folders or Git repositories.'
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-5">
        <FormField label={t('project.nameLabel', 'Project Name')} htmlFor="project-name">
          <Input
            id="project-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('project.namePlaceholder', 'e.g. beasy, storefront, platform...')}
          />
        </FormField>

        <ProjectModePicker value={workspaceMode} onChange={handleModeChange} />

        <ProjectRepoList
          workspaceMode={workspaceMode}
          repos={repos}
          onAddFolders={() => void handleAddFolders()}
          onRemoveRepo={(p) => {
            const next = repos.filter((item) => item.path !== p)
            setRepos(next)
            if (workspaceMode === 'worktree' && !next.some((item) => !item.isGit)) {
              setError(null)
            }
          }}
        />

        {isEdit && (
          <ProjectConnectorDisclosure
            projectId={target.projectId}
            projectName={name || initialProject?.name || ''}
          />
        )}

        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>

      <DialogFooter>
        <Button variant="ghost" disabled={submitting} onClick={closeProjectEditor}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          disabled={submitting || !name.trim() || invalidWorktree}
          onClick={() => void handleSubmit()}
        >
          {isEdit ? t('common.save', 'Save') : t('project.createButton', 'Done')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}

export function ProjectEditorDialog() {
  const target = useUiShellStore((s) => s.projectEditor)
  const closeProjectEditor = useUiShellStore((s) => s.closeProjectEditor)
  const existingProject = useWorkspaceStore((s) =>
    target?.mode === 'edit' ? (s.projects.find((p) => p.id === target.projectId) ?? null) : null
  )

  if (!target) {
    return null
  }

  const key = target.mode === 'edit' ? `edit-${target.projectId}` : 'create'

  return (
    <Dialog open onOpenChange={(open) => !open && closeProjectEditor()}>
      <ProjectEditorBody key={key} target={target} initialProject={existingProject} />
    </Dialog>
  )
}
