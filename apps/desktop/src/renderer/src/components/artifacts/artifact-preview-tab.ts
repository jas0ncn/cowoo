import type { ThreadArtifact } from '@cowoo/shared'
import { useUiShellStore } from '@/state/ui-shell-store'

export function openArtifactPreview(artifact: ThreadArtifact, pinned = false) {
  useUiShellStore.getState().openTool({
    kind: 'file',
    projectId: artifact.projectId,
    threadId: artifact.threadId,
    path: artifact.logicalPath,
    workspacePath: artifact.logicalPath,
    displayName: artifact.fileName,
    ...(pinned ? { pinned: true } : {})
  })
}
