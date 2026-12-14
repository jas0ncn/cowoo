import { displayWorkspacePath, type FilePreview } from '@cowoo/shared'
import { Suspense, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileHtmlPreview } from './FileHtmlPreview'
import { FileMarkdownPreview } from './FileMarkdownPreview'
import { FILE_PREVIEWS, type ArtifactPreviewProps } from './file-preview-registry'

export function FilePreviewContent({
  tab,
  file,
  markdownRef,
  displayPath,
  ...artifact
}: ArtifactPreviewProps & {
  tab: WorkspaceFileTab
  file: FilePreview
  displayPath: string
  markdownRef: RefObject<HTMLDivElement | null>
}) {
  const { t } = useTranslation()
  if (artifact.kind === 'html') {
    return (
      <FileHtmlPreview
        html={artifact.content}
        filePath={file.path}
        workspace={tab}
        displayPath={file.workspacePath ? displayWorkspacePath(file.workspacePath) : displayPath}
        localPath={file.localPath}
        dirty={Boolean(tab.dirty)}
      />
    )
  }
  if (artifact.kind === 'markdown') {
    return (
      <FileMarkdownPreview
        origin={tab}
        commentAnchor={tab.commentAnchor}
        commentQuote={tab.commentQuote}
        findRef={markdownRef}
        line={tab.line}
        lineRequest={tab.lineRequest}
        text={artifact.content}
        path={file.path}
        projectId={tab.projectId}
        threadId={tab.threadId}
      />
    )
  }
  const Viewer = FILE_PREVIEWS[artifact.kind].Viewer
  if (!Viewer) return null
  return (
    <Suspense fallback={<p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>}>
      <Viewer {...artifact} />
    </Suspense>
  )
}
