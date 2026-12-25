import { FileDefaultAppButton } from './FileDefaultAppButton'
import { FileLiveReloadNotice } from './FileLiveReloadNotice'
import {
  displayWorkspacePath,
  isLocalHtmlFilePath,
  type FileBrowserPreview,
  type FileLocation
} from '@cowoo/shared'
import { recordFilePreview } from './file-preview-usage'
import { lazy, memo, Suspense, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { FileAddressBar } from './FileAddressBar'
import { FileDocument } from './FileDocument'
import {
  AttachmentPdfTabPanel,
  DraftPdfTabPanel,
  WorkspacePdfPreviewBody
} from './WorkspacePdfTabPanel'
import { WorkspaceImage, FileUnavailable } from './WorkspaceImage'
import {
  fileManagerActionLabel,
  isDesktopFileManagerAvailable,
  resolveFileManagerMode
} from './file-manager-labels'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import { useOpenInFileManager } from './use-open-in-file-manager'
import { useWorkspaceFileRequest } from './use-workspace-file-request'
import { useWorkspaceFileWatch } from './use-workspace-file-watch'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceFileLiveStore, workspaceFileLiveKey } from '@/state/workspace-file-live'
import { toolTabId, type WorkspaceFileTab } from '@/state/workspace-tool-tabs'

import type { FileTabViewState } from './file-tab-view-state'

const FileVideoPreview = lazy(() => import('./FileVideoPreview'))
const LargeSvgReadonlyPreview = lazy(() => import('./artifacts/LargeSvgReadonlyPreview'))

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
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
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
    const missing = Boolean(result?.error?.includes('Daemon 404'))
    const addressFile: FileLocation = file ?? {
      path: tab.path,
      workspacePath: tab.workspacePath ?? null
    }
    const canRevealUnavailable = Boolean(file) && !missing && isDesktopFileManagerAvailable()
    const unavailableTargetPath = addressFile.workspacePath ?? addressFile.path
    const canOpenUnavailableHtml =
      Boolean(file) &&
      !missing &&
      !addressFile.isDirectory &&
      isLocalHtmlFilePath(tab.displayName ?? unavailableTargetPath) &&
      isDesktopHtmlBrowserAvailable()
    const unavailableMode = resolveFileManagerMode(
      unavailableTargetPath,
      Boolean(addressFile.isDirectory)
    )
    const unavailableDisplayPath = addressFile.workspacePath
      ? displayWorkspacePath(addressFile.workspacePath)
      : addressFile.path
    return (
      <section className="flex h-full flex-col">
        <FileAddressBar
          workspace={tab}
          displayName={tab.displayName}
          file={addressFile}
          missing={missing}
        >
          {!missing && file && (
            <FileLiveReloadNotice
              workspace={tab}
              path={file.workspacePath ?? tab.path}
              signal={reloadToken}
            />
          )}
        </FileAddressBar>
        {!result ? (
          <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>
        ) : file?.kind === 'pdf' ? (
          <WorkspacePdfPreviewBody tab={tab} file={file} reloadToken={reloadToken} />
        ) : file?.kind === 'video' ? (
          <Suspense
            fallback={<p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>}
          >
            <FileVideoPreview file={file} workspace={tab} reloadToken={reloadToken} />
          </Suspense>
        ) : file?.kind === 'image' ? (
          file.fallbackReason === 'exceeds_text_limit' ? (
            <Suspense
              fallback={<p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>}
            >
              <LargeSvgReadonlyPreview
                workspace={tab}
                path={file.path}
                reloadToken={reloadToken}
                viewStateRef={viewStateRef}
              />
            </Suspense>
          ) : (
            <div className="grid min-h-0 flex-1 place-items-center overflow-auto p-4">
              <WorkspaceImage
                key={reloadToken}
                workspace={tab}
                src={file.path}
                alt={file.path.split(/[\\/]/).pop()}
              />
            </div>
          )
        ) : (
          <FileUnavailable
            name={tab.path}
            missing={missing}
            hint={
              canOpenUnavailableHtml
                ? t(
                    'htmlPreview.unavailableHint',
                    'This HTML file exceeds the inline preview limit or cannot be rendered inline. Open it in your default browser instead.'
                  )
                : undefined
            }
            openBrowserLabel={
              canOpenUnavailableHtml ? t('htmlPreview.openInBrowser', 'Open in browser') : undefined
            }
            onOpenInBrowser={
              canOpenUnavailableHtml
                ? () => {
                    void openHtmlInBrowser({
                      workspace: tab,
                      path: unavailableTargetPath,
                      displayPath: unavailableDisplayPath,
                      localPath: addressFile.localPath
                    })
                  }
                : undefined
            }
            revealLabel={
              canRevealUnavailable ? fileManagerActionLabel(t, unavailableMode) : undefined
            }
            onReveal={
              canRevealUnavailable
                ? () => {
                    void openInFileManager({
                      workspace: tab,
                      path: unavailableTargetPath,
                      displayPath: unavailableDisplayPath,
                      mode: unavailableMode,
                      localPath: addressFile.localPath
                    })
                  }
                : undefined
            }
          >
            {file && !missing && <FileDefaultAppButton file={file} workspace={tab} />}
          </FileUnavailable>
        )}
      </section>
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
