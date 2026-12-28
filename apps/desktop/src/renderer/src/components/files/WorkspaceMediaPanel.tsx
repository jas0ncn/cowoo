import { isThreadArchived, type FileBrowserPreview, type FileLocation } from '@cowoo/shared'
import { lazy, Suspense, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileAddressBar } from './FileAddressBar'
import type { FileTabViewState } from './file-tab-view-state'
import { ArtifactHistoricalMediaView } from './studio/ArtifactHistoricalMediaView'
import { ArtifactRevisionBanners } from './studio/ArtifactHistoricalVersionBanner'
import { ArtifactRevisionBar, useArtifactForFile } from './studio/ArtifactRevisionBar'
import { VideoCompareView } from './studio/compare/VideoCompareView'
import { ImageStudioViewer } from './studio/image/ImageStudioViewer'
import { useArtifactRevisionView } from './studio/use-artifact-revision-view'
import { VideoStudioViewer } from './studio/video/VideoStudioViewer'
import { WorkspaceMediaFallback } from './WorkspaceMediaFallback'
import { WorkspacePdfPreviewBody } from './WorkspacePdfTabPanel'

const LargeSvgReadonlyPreview = lazy(() => import('./artifacts/LargeSvgReadonlyPreview'))

export function WorkspaceMediaPanel({
  tab,
  scope,
  file,
  loaded,
  missing,
  reloadToken,
  viewStateRef
}: {
  tab: WorkspaceFileTab
  scope: string
  file?: Extract<FileBrowserPreview, { kind: string }>
  loaded: boolean
  missing: boolean
  reloadToken: number
  viewStateRef: RefObject<FileTabViewState | null>
}) {
  const { t } = useTranslation()
  const archived = useWorkspaceStore((s) =>
    tab.threadId
      ? isThreadArchived(
          s.threadsByProject[tab.projectId]?.find((item) => item.id === tab.threadId)
        )
      : false
  )
  const logicalPath = file?.workspacePath ?? tab.workspacePath ?? tab.path
  const artifact = useArtifactForFile(tab.threadId, logicalPath)
  const revView = useArtifactRevisionView({ tab, scope, threadId: tab.threadId, artifact })
  const [saveFrameSeq, setSaveFrameSeq] = useState(0)

  const addressFile: FileLocation = file ?? {
    path: tab.path,
    workspacePath: tab.workspacePath ?? null
  }
  const canCompare = Boolean(file && !missing && (file.kind === 'image' || file.kind === 'video'))
  const showHistorical = Boolean(
    !revView.comparingRev && revView.viewingRev && tab.threadId && artifact
  )
  const canSaveVideoFrame =
    file?.kind === 'video' &&
    file.playable &&
    !missing &&
    !archived &&
    !revView.comparingRev &&
    !showHistorical
  const revContext = {
    projectId: tab.projectId,
    threadId: tab.threadId,
    artifact,
    archived,
    canCompare
  }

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
        {((!missing && file) || showHistorical) && (
          <ArtifactRevisionBar
            {...revContext}
            viewingRev={revView.viewingRev}
            comparingRev={revView.comparingRev}
            onViewRevision={revView.viewRevision}
            onCompare={revView.compareRevision}
          />
        )}
      </FileAddressBar>
      <ArtifactRevisionBanners
        {...revContext}
        viewingRev={revView.comparingRev ? null : revView.viewingRev}
        latestRevNum={revView.latestRevNum}
        reloadToken={reloadToken}
        showLiveUpdate={!missing && Boolean(file)}
        onReturnToLatest={revView.exitToLatest}
        onCompare={revView.compareRevision}
      />
      {showHistorical && revView.viewingRev && tab.threadId && artifact ? (
        <ArtifactHistoricalMediaView
          tab={tab}
          file={file}
          threadId={tab.threadId}
          artifactId={artifact.id}
          revision={revView.viewingRev}
        />
      ) : !loaded ? (
        <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>
      ) : file?.kind === 'pdf' ? (
        <WorkspacePdfPreviewBody tab={tab} file={file} reloadToken={reloadToken} />
      ) : file?.kind === 'video' ? (
        revView.comparingRev && tab.threadId && artifact?.id ? (
          <VideoCompareView
            file={file}
            tab={tab}
            reloadToken={reloadToken}
            artifactId={artifact.id}
            revision={revView.comparingRev}
            archived={archived}
            onClose={() => revView.compareRevision(null)}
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
            comparingRev={revView.comparingRev}
            onCloseCompare={() => revView.compareRevision(null)}
          />
        )
      ) : (
        <WorkspaceMediaFallback tab={tab} file={file} addressFile={addressFile} missing={missing} />
      )}
    </section>
  )
}
