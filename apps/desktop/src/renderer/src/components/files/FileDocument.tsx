import { isThreadArchived, type FilePreview } from '@cowoo/shared'
import { Code, Eye, Save } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileAddressBar } from './FileAddressBar'
import { FileFindBar } from './FileFindBar'
import { FileMarkdown } from './FileMarkdown'
import { markdownPath } from './file-preview-usage'
import { useFileFind } from './use-file-find'
import type { FileEditorSession } from './FileCodePreview'
import { Button } from '@/components/ui/button'
import { daemonFetch } from '@/lib/daemon-client'
import { useGitReviewStore } from '@/state/git-review-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { acknowledgeWorkspaceFileRevision, workspaceFileLiveKey } from '@/state/workspace-file-live'
import type { WorkspaceFileLiveUpdate } from '@/state/workspace-file-live'
import { useWorkspaceStore } from '@/state/workspace-store'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'

const FileCodePreview = lazy(() => import('./FileCodePreview'))

export function FileDocument({
  tab,
  file,
  stale,
  scope,
  liveUpdate
}: {
  scope: string
  tab: WorkspaceFileTab
  file: FilePreview
  stale: boolean
  liveUpdate: WorkspaceFileLiveUpdate | undefined
}) {
  const { t } = useTranslation()
  const threadArchived = useWorkspaceStore((s) =>
    tab.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const nameForKind = tab.displayName ?? file.path
  const markdown = markdownPath.test(nameForKind)
  const [preview, setPreview] = useState(markdown && tab.line == null)
  useEffect(() => {
    if (tab.line != null) setPreview(false)
  }, [tab.line, tab.lineRequest])
  const [rendered, setRendered] = useState(file.content)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedRevision, setSavedRevision] = useState(file.revision)
  const busy = useRef(false)
  const dirty = useRef(false)
  const revision = useRef(file.revision)
  const id = toolTabId(tab)
  const session = useRef<FileEditorSession>({
    initial: file.content,
    text: () => file.content,
    change: () => {},
    save: () => {}
  })
  const find = useFileFind(preview, rendered)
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
      if (tab.threadId) {
        void useGitReviewStore.getState().refreshStatus(tab.threadId, { force: true })
      }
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
  session.current.change = () => markDirty(true)
  session.current.save = () => void save()
  const action = t(preview ? 'files.source' : 'files.preview')
  return (
    <section ref={find.panelRef} className="flex h-full min-w-0 flex-col">
      <FileAddressBar
        workspace={tab}
        displayName={tab.displayName}
        file={stale ? { ...file, workspacePath: null } : file}
      >
        {markdown && (
          <Button
            variant="ghost"
            size="icon-sm"
            title={action}
            aria-label={action}
            onClick={() => {
              if (!preview) setRendered(session.current.text())
              setPreview(!preview)
            }}
          >
            {preview ? <Code /> : <Eye />}
          </Button>
        )}
        {(!preview || tab.dirty) && (
          <Button
            variant="ghost"
            size="icon-sm"
            title={t('common.save')}
            aria-label={t('common.save')}
            disabled={!tab.dirty || saving || stale || threadArchived}
            onClick={() => void save()}
          >
            <Save />
          </Button>
        )}
      </FileAddressBar>
      {find.open && <FileFindBar {...find.bar} />}
      {stale && (
        <p role="status" className="p-2 text-xs text-muted-foreground">
          {t(
            'files.workspaceChanged',
            'The workspace changed. Switch back before saving this draft.'
          )}
        </p>
      )}
      {tab.dirty && liveUpdate && (
        <p role="status" className="p-2 text-xs text-destructive">
          {t(
            'files.changedOnDisk',
            'This file changed on disk. Your unsaved edits are kept; review before saving.'
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="select-text p-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <div ref={find.contentRef} className="min-h-0 min-w-0 flex-1 overflow-auto">
        {preview ? (
          <div ref={find.markdownRef}>
            <FileMarkdown
              text={rendered}
              path={file.path}
              projectId={tab.projectId}
              threadId={tab.threadId}
            />
          </div>
        ) : (
          <Suspense fallback={null}>
            <FileCodePreview
              projectId={tab.projectId}
              threadId={tab.threadId}
              file={file}
              displayName={tab.displayName}
              blameRevision={savedRevision}
              line={tab.line}
              lineRequest={tab.lineRequest}
              session={session}
              find={find.open ? find.codeFind : undefined}
            />
          </Suspense>
        )}
      </div>
    </section>
  )
}
