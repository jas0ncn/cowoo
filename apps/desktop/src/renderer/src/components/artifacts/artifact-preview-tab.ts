import type { ArtifactSelectionRef, ThreadArtifact } from '@cowoo/shared'
import { useUiShellStore } from '@/state/ui-shell-store'

export function openArtifactPreview(
  artifact: ThreadArtifact,
  pinned = false,
  initialStudioMode?: 'refine' | 'compare'
) {
  useUiShellStore.getState().openTool({
    kind: 'file',
    projectId: artifact.projectId,
    threadId: artifact.threadId,
    path: artifact.logicalPath,
    workspacePath: artifact.logicalPath,
    displayName: artifact.fileName,
    ...(initialStudioMode ? { initialStudioMode } : {}),
    ...(pinned ? { pinned: true } : {})
  })
}

export function openArtifactSelection(
  projectId: string,
  threadId: string | null,
  selection: ArtifactSelectionRef
) {
  useUiShellStore.getState().openTool({
    kind: 'file',
    projectId,
    threadId,
    path: selection.artifactPath,
    workspacePath: selection.artifactPath,
    displayName: selection.fileName,
    ...(selection.kind === 'text-range'
      ? { line: selection.startLine, commentQuote: selection.quote }
      : {}),
    focusSelection: selection
  })
}
