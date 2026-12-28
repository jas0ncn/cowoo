import type {
  ArtifactRevisionMatchTarget,
  ArtifactSelectionRef,
  ThreadArtifact
} from '@cowoo/shared'
import { useUiShellStore } from '@/state/ui-shell-store'

export function openArtifactPreview(
  artifact: ThreadArtifact,
  pinned = false,
  options?: {
    initialStudioMode?: 'refine' | 'compare'
    revisionTarget?: ArtifactRevisionMatchTarget | null
  }
) {
  useUiShellStore.getState().openTool({
    kind: 'file',
    projectId: artifact.projectId,
    threadId: artifact.threadId,
    path: artifact.logicalPath,
    workspacePath: artifact.logicalPath,
    displayName: artifact.fileName,
    revisionTarget: options?.revisionTarget ?? null,
    ...(options?.initialStudioMode ? { initialStudioMode: options.initialStudioMode } : {}),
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
