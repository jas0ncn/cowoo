import { lazy, type RefObject } from 'react'
import type { FileArtifactPreviewKind } from '@cowoo/shared'
import type { FileTabViewState } from './file-tab-view-state'

export interface ArtifactPreviewProps {
  kind: FileArtifactPreviewKind
  content: string
  name: string
  searchInputRef: RefObject<HTMLInputElement | null>
  viewStateRef: RefObject<FileTabViewState | null>
  onSwitchToSource(line?: number): void
}

const Svg = lazy(() => import('./artifacts/FileSvgPreview'))
const Mermaid = lazy(() => import('./artifacts/FileMermaidPreview'))
const Csv = lazy(() => import('./artifacts/FileCsvPreview'))
const Tree = lazy(() => import('./artifacts/FileStructuredTreePreview'))

export interface FilePreviewDescriptor {
  defaultPreview: boolean
  lineJumpStaysInPreview: boolean
  findMode: 'markdown' | 'delegate' | 'none'
  overflow: 'auto' | 'hidden'
  previewActionKey: 'files.preview' | 'artifactPreview.treeView'
  Viewer?: typeof Svg
}

const graphic = {
  defaultPreview: true,
  lineJumpStaysInPreview: false,
  findMode: 'none',
  overflow: 'hidden',
  previewActionKey: 'files.preview'
} as const
const table = { ...graphic, findMode: 'delegate', Viewer: Csv } as const
const tree = {
  ...table,
  defaultPreview: false,
  previewActionKey: 'artifactPreview.treeView',
  Viewer: Tree
} as const

export const FILE_PREVIEWS: Record<FileArtifactPreviewKind, FilePreviewDescriptor> = {
  markdown: { ...graphic, lineJumpStaysInPreview: true, findMode: 'markdown', overflow: 'auto' },
  html: graphic,
  svg: { ...graphic, Viewer: Svg },
  mermaid: { ...graphic, Viewer: Mermaid },
  csv: table,
  tsv: table,
  json: tree,
  yaml: tree
}
