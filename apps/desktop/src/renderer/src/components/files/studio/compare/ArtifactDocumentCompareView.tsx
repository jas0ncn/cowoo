import type { ArtifactRevisionSummary, FileArtifactPreviewKind } from '@cowoo/shared'
import type { RefObject } from 'react'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import type { FileTabViewState } from '../../file-tab-view-state'
import { ArtifactTextDiffView } from '../ArtifactTextDiffView'
import { CsvCompareView } from './CsvCompareView'
import { HtmlCompareView } from './HtmlCompareView'
import { MarkdownCompareView } from './MarkdownCompareView'
import { MermaidCompareView } from './MermaidCompareView'
import { StructuredDataCompareView } from './StructuredDataCompareView'
import { SvgCompareView } from './SvgCompareView'

export function ArtifactDocumentCompareView({
  tab,
  threadId,
  artifactId,
  revision,
  kind,
  currentContent,
  logicalPath,
  displayPath,
  name,
  archived,
  searchInputRef,
  viewStateRef,
  onContentChange,
  onSwitchToSource,
  onClose
}: {
  readonly tab: WorkspaceFileTab
  readonly threadId: string
  readonly artifactId: string
  readonly revision: ArtifactRevisionSummary
  readonly kind: FileArtifactPreviewKind | null
  readonly currentContent: string
  readonly logicalPath: string
  readonly displayPath: string
  readonly name: string
  readonly archived: boolean
  readonly searchInputRef: RefObject<HTMLInputElement | null>
  readonly viewStateRef: RefObject<FileTabViewState | null>
  onContentChange?(nextContent: string): void
  onSwitchToSource(line?: number): void
  onClose(): void
}) {
  if (kind === 'html') {
    return (
      <HtmlCompareView
        threadId={threadId}
        artifactId={artifactId}
        revision={revision}
        currentHtml={currentContent}
        displayPath={displayPath}
        archived={archived}
        onClose={onClose}
      />
    )
  }
  if (kind === 'svg') {
    return (
      <SvgCompareView
        threadId={threadId}
        artifactId={artifactId}
        revision={revision}
        currentSvg={currentContent}
        name={name}
        archived={archived}
        onClose={onClose}
      />
    )
  }
  if (kind === 'mermaid') {
    return (
      <MermaidCompareView
        threadId={threadId}
        artifactId={artifactId}
        revision={revision}
        currentCode={currentContent}
        archived={archived}
        onClose={onClose}
      />
    )
  }
  if (kind === 'markdown') {
    return (
      <MarkdownCompareView
        projectId={tab.projectId}
        threadId={threadId}
        artifactId={artifactId}
        revision={revision}
        currentMarkdown={currentContent}
        logicalPath={logicalPath}
        archived={archived}
        onClose={onClose}
      />
    )
  }
  if (kind === 'csv' || kind === 'tsv') {
    return (
      <CsvCompareView
        tab={tab}
        threadId={threadId}
        artifactId={artifactId}
        revision={revision}
        kind={kind}
        currentContent={currentContent}
        logicalPath={logicalPath}
        name={name}
        archived={archived}
        searchInputRef={searchInputRef}
        viewStateRef={viewStateRef}
        onContentChange={onContentChange}
        onSwitchToSource={onSwitchToSource}
        onClose={onClose}
      />
    )
  }
  if (kind === 'json' || kind === 'yaml') {
    return (
      <StructuredDataCompareView
        threadId={threadId}
        artifactId={artifactId}
        revision={revision}
        kind={kind}
        currentText={currentContent}
        archived={archived}
        onClose={onClose}
      />
    )
  }
  return (
    <ArtifactTextDiffView
      threadId={threadId}
      artifactId={artifactId}
      revision={revision}
      currentText={currentContent}
      archived={archived}
      onClose={onClose}
    />
  )
}
