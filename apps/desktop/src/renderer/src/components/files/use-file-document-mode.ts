import { useEffect, useState, type RefObject } from 'react'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import type { FileEditorSession } from './FileCodePreview'
import type { FilePreviewDescriptor } from './file-preview-registry'
import type { FileTabViewState } from './file-tab-view-state'

export function useFileDocumentMode({
  path,
  tab,
  descriptor,
  session,
  setRendered,
  viewStateRef
}: {
  path: string
  tab: WorkspaceFileTab
  descriptor?: FilePreviewDescriptor
  session: RefObject<FileEditorSession>
  setRendered(value: string): void
  viewStateRef: RefObject<FileTabViewState | null>
}) {
  const [preview, setPreview] = useState(() => {
    const stored = viewStateRef.current
    if (stored?.path === path && stored.lineRequest === tab.lineRequest) {
      return stored.preview
    }
    return Boolean(
      tab.line == null ? descriptor?.defaultPreview : descriptor?.lineJumpStaysInPreview
    )
  })
  const [sourceJump, setSourceJump] = useState<{ line: number; request: number }>()
  const [seenLine, setSeenLine] = useState({ line: tab.line, request: tab.lineRequest })
  if (seenLine.line !== tab.line || seenLine.request !== tab.lineRequest) {
    setSeenLine({ line: tab.line, request: tab.lineRequest })
    setSourceJump(undefined)
    if (tab.line != null) {
      if (descriptor?.lineJumpStaysInPreview) setRendered(session.current.text())
      setPreview(Boolean(descriptor?.lineJumpStaysInPreview))
    }
  }
  useEffect(() => {
    const stored = viewStateRef.current
    viewStateRef.current = {
      path,
      preview,
      lineRequest: tab.lineRequest,
      viewport: stored?.path === path ? stored.viewport : undefined
    }
  }, [path, preview, tab.lineRequest, viewStateRef])
  function switchToSource(line?: number) {
    setSourceJump(line == null ? undefined : { line, request: (sourceJump?.request ?? 0) + 1 })
    setPreview(false)
  }
  return { preview, setPreview, sourceJump, switchToSource }
}
