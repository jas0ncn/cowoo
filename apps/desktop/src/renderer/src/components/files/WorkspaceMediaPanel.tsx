import {
  displayWorkspacePath,
  isLocalHtmlFilePath,
  isThreadArchived,
  type ArtifactRevisionSummary,
  type FileBrowserPreview,
  type FileLocation
} from '@cowoo/shared'
import { lazy, Suspense, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileAddressBar } from './FileAddressBar'
import { FileDefaultAppButton } from './FileDefaultAppButton'
import {
  fileManagerActionLabel,
  isDesktopFileManagerAvailable,
  resolveFileManagerMode
} from './file-manager-labels'
import type { FileTabViewState } from './file-tab-view-state'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import {
  ArtifactLiveUpdateBanner,
  ArtifactRevisionBar,
  useArtifactForFile
} from './studio/ArtifactRevisionBar'
import { VideoCompareView } from './studio/compare/VideoCompareView'
import { ImageStudioViewer } from './studio/image/ImageStudioViewer'
import { VideoStudioViewer } from './studio/video/VideoStudioViewer'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import { useOpenInFileManager } from './use-open-in-file-manager'
import { FileUnavailable } from './WorkspaceImage'
import { WorkspacePdfPreviewBody } from './WorkspacePdfTabPanel'

const LargeSvgReadonlyPreview = lazy(() => import('./artifacts/LargeSvgReadonlyPreview'))

export function WorkspaceMediaPanel({
  tab,
  file,
  loaded,
  missing,
  reloadToken,
  viewStateRef
}: {
  tab: WorkspaceFileTab
  file?: Extract<FileBrowserPreview, { kind: string }>
  loaded: boolean
  missing: boolean
  reloadToken: number
  viewStateRef: RefObject<FileTabViewState | null>
}) {
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const archived = useWorkspaceStore((s) =>
    tab.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const logicalPath = file?.workspacePath ?? tab.workspacePath ?? tab.path
  const artifact = useArtifactForFile(tab.threadId, logicalPath)
  const [comparingRev, setComparingRev] = useState<ArtifactRevisionSummary | null>(null)
  const [saveFrameSeq, setSaveFrameSeq] = useState(0)

  const addressFile: FileLocation = file ?? {
    path: tab.path,
    workspacePath: tab.workspacePath ?? null
  }
  const canSaveVideoFrame =
    file?.kind === 'video' && file.playable && !missing && !archived && !comparingRev
  const unavailableTargetPath = addressFile.workspacePath ?? addressFile.path
  const canRevealUnavailable = Boolean(file) && !missing && isDesktopFileManagerAvailable()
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
        {canSaveVideoFrame && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-video-save-frame-btn
            className="h-7 shrink-0 px-2 text-xs"
            onClick={() => setSaveFrameSeq((n) => n + 1)}
          >
            {t('studio.saveFramePng')}
          </Button>
        )}
        {!missing && file && (
          <ArtifactRevisionBar
            projectId={tab.projectId}
            threadId={tab.threadId}
            artifact={artifact}
            archived={archived}
            comparingRev={comparingRev}
            onCompare={setComparingRev}
          />
        )}
      </FileAddressBar>
      {!missing && file && (
        <ArtifactLiveUpdateBanner
          projectId={tab.projectId}
          threadId={tab.threadId}
          artifact={artifact}
          archived={archived}
          reloadToken={reloadToken}
          onCompare={setComparingRev}
        />
      )}
      {!loaded ? (
        <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : file?.kind === 'pdf' ? (
        <WorkspacePdfPreviewBody tab={tab} file={file} reloadToken={reloadToken} />
      ) : file?.kind === 'video' ? (
        comparingRev && tab.threadId && artifact?.id ? (
          <VideoCompareView
            file={file}
            tab={tab}
            reloadToken={reloadToken}
            artifactId={artifact.id}
            revision={comparingRev}
            archived={archived}
            onClose={() => setComparingRev(null)}
          />
        ) : (
          <VideoStudioViewer
            file={file}
            tab={tab}
            reloadToken={reloadToken}
            saveFrameSeq={saveFrameSeq}
            preferredAgentId={artifact?.updatedByAgentId}
          />
        )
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
          <ImageStudioViewer
            tab={tab}
            logicalPath={logicalPath}
            reloadToken={reloadToken}
            artifactId={artifact?.id}
            preferredAgentId={artifact?.updatedByAgentId}
            comparingRev={comparingRev}
            onCloseCompare={() => setComparingRev(null)}
          />
        )
      ) : (
        <FileUnavailable
          name={tab.path}
          missing={missing}
          hint={canOpenUnavailableHtml ? t('htmlPreview.unavailableHint') : undefined}
          openBrowserLabel={canOpenUnavailableHtml ? t('htmlPreview.openInBrowser') : undefined}
          onOpenInBrowser={
            canOpenUnavailableHtml
              ? () =>
                  void openHtmlInBrowser({
                    workspace: tab,
                    path: unavailableTargetPath,
                    displayPath: unavailableDisplayPath,
                    localPath: addressFile.localPath
                  })
              : undefined
          }
          revealLabel={
            canRevealUnavailable ? fileManagerActionLabel(t, unavailableMode) : undefined
          }
          onReveal={
            canRevealUnavailable
              ? () =>
                  void openInFileManager({
                    workspace: tab,
                    path: unavailableTargetPath,
                    displayPath: unavailableDisplayPath,
                    mode: unavailableMode,
                    localPath: addressFile.localPath
                  })
              : undefined
          }
        >
          {file && !missing && <FileDefaultAppButton file={file} workspace={tab} />}
        </FileUnavailable>
      )}
    </section>
  )
}
