import type { FileBrowserPreview } from '@cowoo/shared'
import { memo, useEffect, useRef } from 'react'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceFileLiveStore, workspaceFileLiveKey } from '@/state/workspace-file-live'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileDocument } from './FileDocument'
import { recordFilePreview } from './file-preview-usage'
import type { FileTabViewState } from './file-tab-view-state'
import { useWorkspaceFileRequest } from './use-workspace-file-request'
import { useWorkspaceFileWatch } from './use-workspace-file-watch'
import { WorkspaceMediaPanel } from './WorkspaceMediaPanel'
import { AttachmentPdfTabPanel, DraftPdfTabPanel } from './WorkspacePdfTabPanel'

export const WorkspaceFilePanel = memo(function WorkspaceFilePanel({
  tab,
  scope
}: {
  tab: WorkspaceFileTab
  scope: string
}) {
  if (tab.draftAttachment) {
    return <DraftPdfTabPanel tab={tab} scope={scope} />
  }
  if (tab.attachmentId && tab.threadId) {
    return <AttachmentPdfTabPanel tab={tab} />
  }
  return <WorkspaceRegularFilePanel tab={tab} scope={scope} />
})

function WorkspaceRegularFilePanel({ tab, scope }: { tab: WorkspaceFileTab; scope: string }) {
  const viewStateRef = useRef<FileTabViewState | null>(null)
  const liveKey = workspaceFileLiveKey(tab.projectId, tab.threadId, tab.path)
  const liveUpdate = useWorkspaceFileWatch(tab, tab.path)
  const liveSignal = useWorkspaceFileLiveStore((s) => s.signals[liveKey] ?? 0)
  const reloadToken = tab.dirty ? 0 : liveSignal
  const result = useWorkspaceFileRequest<FileBrowserPreview>(
    tab,
    'preview',
    tab.path,
    !tab.dirty,
    tab.dirty,
    (settled, elapsedMs) => recordFilePreview(tab.line != null, settled, elapsedMs),
    reloadToken
  )
  const file = result?.data
  const stale = result?.stale ?? false
  const id = toolTabId(tab)

  useEffect(() => {
    if (file)
      useUiShellStore
        .getState()
        .updateFileTab(id, { workspacePath: stale ? null : file.workspacePath }, scope)
  }, [file, id, stale, scope])

  useEffect(() => {
    if (!liveUpdate) return
    const consumed = liveUpdate.deleted
      ? result?.error !== undefined
      : file !== undefined && (!('revision' in file) || file.revision === liveUpdate.revision)
    if (consumed) useWorkspaceFileLiveStore.getState().clearUpdate(liveKey)
  }, [file, result, liveUpdate, liveKey])

  if (!file || 'kind' in file) {
    return (
      <WorkspaceMediaPanel
        tab={tab}
        scope={scope}
        file={file}
        loaded={Boolean(result)}
        missing={Boolean(result?.error?.includes('Daemon 404'))}
        reloadToken={reloadToken}
        viewStateRef={viewStateRef}
      />
    )
  }

  return (
    <FileDocument
      key={`${file.path}:${file.revision}`}
      file={file}
      tab={tab}
      stale={stale}
      scope={scope}
      liveUpdate={liveUpdate}
      reloadToken={reloadToken}
      viewStateRef={viewStateRef}
    />
  )
}
