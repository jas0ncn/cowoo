import { isThreadArchived, type FileLocation } from '@cowoo/shared'
import { CornerDownLeft, MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { addArtifactReferences } from '@/components/artifacts/artifact-composer-dispatch'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { BrowserWorkspace } from './use-workspace-file-request'

export function FileChatActions({
  file,
  workspace,
  missing
}: {
  file: FileLocation
  workspace: BrowserWorkspace
  missing: boolean
}) {
  const { t } = useTranslation()
  const { projectId, threadId } = workspace
  const thread = useWorkspaceStore((s) =>
    s.threadsByProject[projectId]?.find(({ id }) => id === threadId)
  )
  const path = file.workspacePath
  if (!threadId || !thread || !path || missing || file.isDirectory || isThreadArchived(thread))
    return null
  const addLabel = t('artifacts.addToChat')
  const askLabel = t('artifacts.ask')
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        title={addLabel}
        aria-label={addLabel}
        onClick={() => addArtifactReferences(projectId, threadId, [path], false)}
      >
        <CornerDownLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        title={askLabel}
        aria-label={askLabel}
        onClick={() => addArtifactReferences(projectId, threadId, [path], true)}
      >
        <MessageSquare />
      </Button>
    </>
  )
}
