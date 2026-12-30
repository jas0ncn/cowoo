import type {
  Project,
  ResolveLocalWorkspaceFolderResponse,
  ResolvedProjectFolder
} from '@cowoo/shared'
import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { extractDroppedEntries, pickFoldersWithWebFallback } from '@/lib/folder-drop-transfer'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ThreadDirectoryDropzone } from './ThreadDirectoryDropzone'

export function PickThreadDirectoryDialog({
  project,
  open,
  onOpenChange
}: {
  project: Project
  open: boolean
  onOpenChange(open: boolean): void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <Picker key={project.id} project={project} close={() => onOpenChange(false)} />}
    </Dialog>
  )
}
function Picker({ project, close }: { project: Project; close(): void }) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const openDraft = useWorkspaceStore((s) => s.openTaskThreadDraft)
  const root = project.repos[0]
  const [busy, setBusy] = useState(false)
  const [spinner, setSpinner] = useState(false)
  const [state, setState] = useState<{
    folder?: ResolvedProjectFolder
    candidates?: ResolvedProjectFolder[]
    error?: string
  }>({})
  useEffect(() => {
    if (!busy) return
    const id = setTimeout(() => setSpinner(true), 150)
    return () => clearTimeout(id)
  }, [busy])
  const select = (folder: ResolvedProjectFolder) => setState({ folder })
  const error = (message: string) => setState({ error: message })
  async function choose(data?: DataTransfer) {
    if (busy || !daemon) return
    setBusy(true)

    try {
      const picked = data
        ? await extractDroppedEntries(data)
        : await pickFoldersWithWebFallback({ multiple: false, defaultPath: root?.path })
      if (!picked.totalItems) return
      if (picked.unreadableCount) return error(t('localWorkspace.unreadable'))
      if (picked.nonFolderCount === picked.totalItems) return error(t('localWorkspace.files'))
      if (picked.totalItems > 1) return error(t('localWorkspace.single'))
      const body =
        picked.mode === 'paths'
          ? { kind: 'path', path: picked.paths[0] }
          : { kind: 'fingerprint', ...picked.folders[0] }
      const result = await daemonFetch<ResolveLocalWorkspaceFolderResponse>(
        daemon,
        `/api/projects/${encodeURIComponent(project.id)}/local-workspace/resolve`,
        { method: 'POST', body: JSON.stringify(body) }
      )
      if (result.status === 'resolved') select(result.folder)
      else if (result.status === 'ambiguous') setState({ candidates: result.candidates })
      else
        error(
          result.code === 'outside_project'
            ? t('localWorkspace.outside', { project: root?.name ?? project.name })
            : result.code === 'not_directory'
              ? t('localWorkspace.files')
              : t('localWorkspace.unreadable')
        )
    } catch {
      error(t('localWorkspace.unreadable'))
    } finally {
      setBusy(false)
      setSpinner(false)
    }
  }
  function submit() {
    if (!state.folder || busy) return
    if (state.folder.isProjectRoot) openDraft(project.id)
    else openDraft(project.id, { mode: 'existing', path: state.folder.subpath })
    close()
  }
  return (
    <DialogContent
      className="max-w-[460px]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (
          e.key === 'Enter' &&
          state.folder &&
          !e.nativeEvent.isComposing &&
          !(e.target as HTMLElement).closest('button')
        ) {
          e.preventDefault()
          submit()
        }
      }}
    >
      <DialogTitle>{t('localWorkspace.pickDialogTitle')}</DialogTitle>
      <DialogDescription className="mt-1 break-words">
        {t('localWorkspace.pickDialogDescription', { project: root?.name ?? project.name })}
      </DialogDescription>
      <ThreadDirectoryDropzone
        {...state}
        busy={busy}
        spinner={spinner}
        choose={choose}
        clear={() => setState({})}
        select={select}
        project={root?.name ?? project.name}
      />
      <DialogFooter className="mt-4">
        <Button variant="ghost" onClick={close}>
          {t('common.cancel')}
        </Button>
        <Button disabled={!state.folder || busy} onClick={submit}>
          {t('localWorkspace.createThreadButton')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
