import {
  displayWorkspacePath,
  isLocalHtmlFilePath,
  isThreadArchived,
  type FilePreview
} from '@cowoo/shared'
import { Code, Eye, Save } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileAddressBar } from './FileAddressBar'
import { FileDocumentNotices } from './FileDocumentNotices'
import { FileFindBar } from './FileFindBar'
import { FileHtmlPreview } from './FileHtmlPreview'
import { FileMarkdownPreview } from './FileMarkdownPreview'
import { markdownPath } from './file-preview-usage'
import { useFileFind } from './use-file-find'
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
  const html = isLocalHtmlFilePath(nameForKind)
  const previewable = markdown || html
  const [preview, setPreview] = useState(markdown || (html && tab.line == null))
  useEffect(() => {
    if (tab.line != null) {
      if (markdown) {
        setRendered(session.current.text())
      }
      setPreview(markdown)
    }
  }, [markdown, tab.line, tab.lineRequest])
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
  const find = useFileFind(markdown && preview, rendered, html && preview)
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
  const htmlDisplayPath = file.workspacePath
    ? displayWorkspacePath(file.workspacePath)
    : (tab.displayName ?? file.path)
  return (
    <section ref={find.panelRef} className="flex h-full min-w-0 flex-col">
      <FileAddressBar
        workspace={tab}
        displayName={tab.displayName}
        dirty={Boolean(tab.dirty)}
        file={stale ? { ...file, workspacePath: null } : file}
      >
        {previewable && (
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
      {find.open && !(html && preview) && <FileFindBar {...find.bar} />}
      <FileDocumentNotices
        stale={stale}
        changedOnDisk={Boolean(tab.dirty && liveUpdate)}
        error={error}
      />
      <div
        ref={find.contentRef}
        className={cn(
          'min-h-0 min-w-0 flex-1',
          preview && html ? 'overflow-hidden' : 'overflow-auto'
        )}
      >
        {preview ? (
          html ? (
            <FileHtmlPreview
              html={rendered}
              filePath={file.path}
              workspace={tab}
              displayPath={htmlDisplayPath}
              localPath={file.localPath}
              dirty={Boolean(tab.dirty)}
            />
          ) : (
            <FileMarkdownPreview
              origin={tab}
              commentAnchor={tab.commentAnchor}
              commentQuote={tab.commentQuote}
              findRef={find.markdownRef}
              line={tab.line}
              lineRequest={tab.lineRequest}
              text={rendered}
              path={file.path}
              projectId={tab.projectId}
              threadId={tab.threadId}
            />
          )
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
