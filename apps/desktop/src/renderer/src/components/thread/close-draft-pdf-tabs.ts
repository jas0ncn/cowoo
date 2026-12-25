import { useUiShellStore } from '@/state/ui-shell-store'
import { toolTabId } from '@/state/workspace-tool-tabs'

export function closeDraftPdfTabs(draftKey: string, localIds: ReadonlySet<string>): void {
  const { sessions, closeTool } = useUiShellStore.getState()
  for (const [scope, session] of Object.entries(sessions)) {
    for (const tab of session.toolTabs) {
      if (
        tab.kind === 'file' &&
        tab.draftAttachment?.draftKey === draftKey &&
        localIds.has(tab.draftAttachment.localId)
      ) {
        closeTool(toolTabId(tab), scope)
      }
    }
  }
}
