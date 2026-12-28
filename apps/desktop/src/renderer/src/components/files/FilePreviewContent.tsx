import { displayWorkspacePath, type ArtifactRevisionSummary, type FilePreview } from '@cowoo/shared'
import { Suspense, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileHtmlPreview } from './FileHtmlPreview'
import { FileMarkdownPreview } from './FileMarkdownPreview'
import { FILE_PREVIEWS, type ArtifactPreviewProps } from './file-preview-registry'

export function FilePreviewContent({
  tab,
  file,
  artifactId,
  comparingRev,
  markdownRef,
  displayPath,
  onContentChange,
  ...artifact
}: ArtifactPreviewProps & {
  tab: WorkspaceFileTab
  file: FilePreview
  artifactId?: string
  comparingRev?: ArtifactRevisionSummary | null
  displayPath: string
  markdownRef: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  const logicalPath = file.workspacePath ?? file.path
  if (artifact.kind === 'html') {
    return (
      <FileHtmlPreview
        html={artifact.content}
        filePath={logicalPath}
        workspace={tab}
        displayPath={file.workspacePath ? displayWorkspacePath(file.workspacePath) : displayPath}
        localPath={file.localPath}
        dirty={Boolean(tab.dirty)}
        initialPickMode={tab.initialStudioMode === 'refine'}
        focusSelection={tab.focusSelection}
        focusSelectionSeq={tab.focusSelectionSeq}
      />
    )
  }
  if (artifact.kind === 'markdown') {
    return (
      <FileMarkdownPreview
        origin={tab}
        commentAnchor={tab.commentAnchor}
        commentQuote={
          tab.commentQuote ??
          (tab.focusSelection?.kind === 'text-range' ? tab.focusSelection.quote : undefined)
        }
        findRef={markdownRef}
        line={tab.line}
        lineRequest={tab.lineRequest ?? tab.focusSelectionSeq}
        text={artifact.content}
        path={logicalPath}
        projectId={tab.projectId}
        threadId={tab.threadId}
      />
    )
  }
  const Viewer = FILE_PREVIEWS[artifact.kind].Viewer
  if (!Viewer) return null
  return (
    <Suspense fallback={<p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>}>
      <Viewer
        {...artifact}
        tab={tab}
        logicalPath={logicalPath}
        artifactId={artifactId}
        comparingRev={comparingRev}
        onContentChange={onContentChange}
      />
    </Suspense>
  )
}
