import type { ArtifactRevisionSummary, FileArtifactPreviewKind, FilePreview } from '@cowoo/shared'
import { lazy, Suspense, useMemo, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import type { FileEditorSession } from '../FileCodePreview'
import { FilePreviewContent } from '../FilePreviewContent'
import type { FileTabViewState } from '../file-tab-view-state'
import { useRevisionText } from './compare/use-revision-content'

const FileCodePreview = lazy(() => import('../FileCodePreview'))

export function ArtifactHistoricalDocumentView({
  tab,
  file,
  threadId,
  artifactId,
  revision,
  kind,
  preview,
  displayPath,
  name,
  searchInputRef,
  viewStateRef,
  markdownRef,
  onSwitchToSource
}: {
  readonly tab: WorkspaceFileTab
  readonly file: FilePreview
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly kind: FileArtifactPreviewKind | null
  readonly preview: boolean
  readonly displayPath: string
  readonly name: string
  readonly searchInputRef: RefObject<HTMLInputElement | null>
  readonly viewStateRef: RefObject<FileTabViewState | null>
  readonly markdownRef: RefObject<HTMLDivElement | null>
  onSwitchToSource(line?: number): void
}) {
  const { t } = useTranslation()
  const { text, loading, error } = useRevisionText(threadId, artifactId, revision.id)

  const historicalFile = useMemo<FilePreview>(
    () => ({
      ...file,
      content: text ?? '',
      revision: revision.id
    }),
    [file, revision.id, text]
  )

  const readOnlySession = useRef<FileEditorSession>({
    initial: '',
    text: () => '',
    change: () => {},
    save: () => {}
  })
  readOnlySession.current = {
    initial: text ?? '',
    text: () => text ?? '',
    change: () => {},
    save: () => {}
  }

  if (loading) {
    return <p className="p-3 text-xs text-muted-foreground">{t('files.loading')}</p>
  }
  if (error || text === null) {
    return <p className="p-3 text-xs text-destructive">{t('artifacts.requestFailed')}</p>
  }

  if (preview && kind) {
    return (
      <div data-historical-document-view className="h-full min-h-0">
        <FilePreviewContent
          tab={tab}
          file={historicalFile}
          artifactId={artifactId}
          comparingRev={null}
          kind={kind}
          content={text}
          displayPath={displayPath}
          name={name}
          searchInputRef={searchInputRef}
          viewStateRef={viewStateRef}
          markdownRef={markdownRef}
          onSwitchToSource={onSwitchToSource}
        />
      </div>
    )
  }

  return (
    <div data-historical-document-view className="h-full min-h-0">
      <Suspense fallback={null}>
        <FileCodePreview
          key={`rev:${revision.id}`}
          projectId={tab.projectId}
          threadId={tab.threadId}
          file={historicalFile}
          displayName={tab.displayName}
          blameRevision={revision.id}
          session={readOnlySession}
          readOnly
        />
      </Suspense>
    </div>
  )
}
