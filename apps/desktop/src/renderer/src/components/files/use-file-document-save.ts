import type { FilePreview } from '@cowoo/shared'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { daemonFetch } from '@/lib/daemon-client'
import { useGitReviewStore } from '@/state/git-review-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { acknowledgeWorkspaceFileRevision, workspaceFileLiveKey } from '@/state/workspace-file-live'
import { useWorkspaceStore } from '@/state/workspace-store'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import type { FileEditorSession } from './FileCodePreview'

export function useFileDocumentSave({
  tab,
  file,
  scope,
  stale,
  threadArchived,
  preview,
  session
}: {
  tab: WorkspaceFileTab
  file: FilePreview
  scope: string
  stale: boolean
  threadArchived: boolean
  preview: boolean
  session: RefObject<FileEditorSession>
}) {
  const { t } = useTranslation()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedRevision, setSavedRevision] = useState(file.revision)
  const busy = useRef(false)
  const dirty = useRef(false)
  const revision = useRef(file.revision)
  const id = toolTabId(tab)

  function markDirty(value: boolean) {
    if (dirty.current === value) return
    dirty.current = value
    useUiShellStore.getState().updateFileTab(id, { dirty: value }, scope)
  }

  async function save() {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || !dirty.current || busy.current || stale || threadArchived) return
    busy.current = true
    setSaving(true)
    setError('')
    const content = session.current.text()
    try {
      const params = new URLSearchParams({ path: file.path })
      if (tab.threadId) params.set('threadId', tab.threadId)
      const saved = await daemonFetch<Pick<FilePreview, 'revision'>>(
        daemon,
        `/api/projects/${encodeURIComponent(tab.projectId)}/files/preview?${params}`,
        { method: 'PUT', body: JSON.stringify({ revision: revision.current, content }) }
      )
      acknowledgeWorkspaceFileRevision(
        workspaceFileLiveKey(tab.projectId, tab.threadId, tab.path),
        saved.revision
      )
      revision.current = saved.revision
      setSavedRevision(saved.revision)
      markDirty(session.current.text() !== content)
      if (tab.threadId)
        void useGitReviewStore.getState().refreshStatus(tab.threadId, { force: true })
    } catch (cause) {
      setError(
        String(cause).includes('Daemon 409')
          ? t('files.conflict')
          : `${t('files.saveFailed')} ${cause}`
      )
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 's' &&
        preview &&
        dirty.current
      ) {
        event.preventDefault()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [preview])

  session.current.change = () => markDirty(true)
  session.current.save = () => void save()
  return { error, saving, savedRevision, markDirty, save }
}
