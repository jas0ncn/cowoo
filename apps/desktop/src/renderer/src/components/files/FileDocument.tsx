import { FileLiveReloadNotice } from './FileLiveReloadNotice'
import { resolveFilePreviewKind, isThreadArchived, type FilePreview } from '@cowoo/shared'
import { Code, Eye, Save } from 'lucide-react'
import { lazy, Suspense, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { FileAddressBar } from './FileAddressBar'
import { FileDocumentNotices } from './FileDocumentNotices'
import { FileFindBar } from './FileFindBar'
import { FilePreviewContent } from './FilePreviewContent'
import { FILE_PREVIEWS } from './file-preview-registry'
import type { FileTabViewState } from './file-tab-view-state'
import { useFileFind } from './use-file-find'
import { useFileDocumentMode } from './use-file-document-mode'
import type { FileEditorSession } from './FileCodePreview'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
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
  liveUpdate,
  reloadToken,
  viewStateRef
}: {
  viewStateRef: RefObject<FileTabViewState | null>
  scope: string
  tab: WorkspaceFileTab
  file: FilePreview
  stale: boolean
  reloadToken: number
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
  const name = tab.displayName ?? file.path
  const kind = resolveFilePreviewKind(name) ?? resolveFilePreviewKind(file.path)
  const descriptor = kind ? FILE_PREVIEWS[kind] : undefined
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
  const { preview, setPreview, sourceJump, switchToSource } = useFileDocumentMode({
    path: file.path,
    tab,
    descriptor,
    session,
    setRendered,
    viewStateRef
  })
  const searchInputRef = useRef<HTMLInputElement>(null)
  const find = useFileFind({
    mode: preview ? (descriptor?.findMode ?? 'none') : 'code',
    contentKey: rendered,
    onDelegateFind: () => {
      searchInputRef.current?.focus()
      searchInputRef.current?.select()
    }
  })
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
  const action = t(preview ? 'files.source' : (descriptor?.previewActionKey ?? 'files.preview'))
  return (
    <section ref={find.panelRef} className="flex h-full min-w-0 flex-col">
      <FileAddressBar
        workspace={tab}
        displayName={tab.displayName}
        dirty={Boolean(tab.dirty)}
        file={stale ? { ...file, workspacePath: null } : file}
      >
        {!stale && (
          <FileLiveReloadNotice
            workspace={tab}
            path={file.workspacePath ?? tab.path}
            signal={reloadToken}
          />
        )}
        {descriptor && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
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
            className="shrink-0"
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
      <FileDocumentNotices
        stale={stale}
        changedOnDisk={Boolean(tab.dirty && liveUpdate)}
        error={error}
      />
      <div
        ref={find.contentRef}
        className={cn(
          'min-h-0 min-w-0 flex-1',
          preview && descriptor?.overflow === 'hidden' ? 'overflow-hidden' : 'overflow-auto'
        )}
      >
        {preview && kind ? (
          <FilePreviewContent
            tab={tab}
            file={file}
            displayPath={name}
            kind={kind}
            content={rendered}
            name={name.split(/[\\/]/).pop() ?? name}
            markdownRef={find.markdownRef}
            searchInputRef={searchInputRef}
            viewStateRef={viewStateRef}
            onSwitchToSource={switchToSource}
          />
        ) : (
          <Suspense fallback={null}>
            <FileCodePreview
              projectId={tab.projectId}
              threadId={tab.threadId}
              file={file}
              displayName={tab.displayName}
              blameRevision={savedRevision}
              line={sourceJump?.line ?? tab.line}
              lineRequest={sourceJump ? -sourceJump.request : tab.lineRequest}
              session={session}
              find={find.open ? find.codeFind : undefined}
            />
          </Suspense>
        )}
      </div>
    </section>
  )
}
