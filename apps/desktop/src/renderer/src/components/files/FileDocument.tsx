import {
  resolveFilePreviewKind,
  isThreadArchived,
  type ArtifactRevisionSummary,
  type FilePreview
} from '@cowoo/shared'
import { lazy, Suspense, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import type { WorkspaceFileLiveUpdate } from '@/state/workspace-file-live'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileAddressBar } from './FileAddressBar'
import type { FileEditorSession } from './FileCodePreview'
import { FileDocumentNotices, FileDocumentToolbarButtons } from './FileDocumentNotices'
import { FileFindBar } from './FileFindBar'
import { FilePreviewContent } from './FilePreviewContent'
import { FILE_PREVIEWS } from './file-preview-registry'
import type { FileTabViewState } from './file-tab-view-state'
import {
  ArtifactLiveUpdateBanner,
  ArtifactRevisionBar,
  useArtifactForFile
} from './studio/ArtifactRevisionBar'
import { ArtifactDocumentCompareView } from './studio/compare/ArtifactDocumentCompareView'
import { useFileDocumentMode } from './use-file-document-mode'
import { useFileDocumentSave } from './use-file-document-save'
import { useFileFind } from './use-file-find'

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
  const artifact = useArtifactForFile(tab.threadId, file.workspacePath ?? tab.path)
  const [rendered, setRendered] = useState(file.content)
  const [comparingRev, setComparingRev] = useState<ArtifactRevisionSummary | null>(null)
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
  const { error, saving, savedRevision, markDirty, save } = useFileDocumentSave({
    tab,
    file,
    scope,
    stale,
    threadArchived,
    preview,
    session
  })

  function handlePreviewContentChange(nextContent: string) {
    setRendered(nextContent)
    session.current.initial = nextContent
    session.current.text = () => nextContent
    markDirty(true)
  }

  const showCompare = Boolean(comparingRev && tab.threadId && artifact)
  const fileName = name.split(/[\\/]/).pop() ?? name
  const action = t(preview ? 'files.source' : (descriptor?.previewActionKey ?? 'files.preview'))
  const sharedPreview = {
    tab,
    displayPath: name,
    name: fileName,
    searchInputRef,
    viewStateRef,
    onContentChange: handlePreviewContentChange,
    onSwitchToSource: switchToSource
  }

  return (
    <section ref={find.panelRef} className="flex h-full min-w-0 flex-col">
      <FileAddressBar
        workspace={tab}
        displayName={tab.displayName}
        dirty={Boolean(tab.dirty)}
        file={stale ? { ...file, workspacePath: null } : file}
      >
        {!stale && (
          <ArtifactRevisionBar
            projectId={tab.projectId}
            threadId={tab.threadId}
            artifact={artifact}
            archived={threadArchived}
            comparingRev={comparingRev}
            onCompare={setComparingRev}
          />
        )}
        <FileDocumentToolbarButtons
          hasDescriptor={Boolean(descriptor)}
          preview={preview}
          previewAction={action}
          dirty={Boolean(tab.dirty)}
          saving={saving}
          stale={stale}
          archived={threadArchived}
          onTogglePreview={() => {
            if (!preview) setRendered(session.current.text())
            setPreview(!preview)
          }}
          onSave={() => void save()}
        />
      </FileAddressBar>
      {!stale && (
        <ArtifactLiveUpdateBanner
          projectId={tab.projectId}
          threadId={tab.threadId}
          artifact={artifact}
          archived={threadArchived}
          reloadToken={reloadToken}
          onCompare={setComparingRev}
        />
      )}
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
          showCompare || (preview && descriptor?.overflow === 'hidden')
            ? 'overflow-hidden'
            : 'overflow-auto'
        )}
      >
        {showCompare && comparingRev && tab.threadId && artifact ? (
          <ArtifactDocumentCompareView
            {...sharedPreview}
            threadId={tab.threadId}
            artifactId={artifact.id}
            revision={comparingRev}
            kind={kind}
            currentContent={preview ? rendered : session.current.text()}
            logicalPath={file.workspacePath ?? file.path}
            archived={threadArchived}
            onClose={() => setComparingRev(null)}
          />
        ) : preview && kind ? (
          <FilePreviewContent
            {...sharedPreview}
            file={file}
            artifactId={artifact?.id}
            comparingRev={null}
            kind={kind}
            content={rendered}
            markdownRef={find.markdownRef}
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
              focusSelection={tab.focusSelection}
              focusSelectionSeq={tab.focusSelectionSeq}
              session={session}
              find={find.open ? find.codeFind : undefined}
            />
          </Suspense>
        )}
      </div>
    </section>
  )
}
