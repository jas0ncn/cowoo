import { isThreadArchived, type FileLocation } from '@cowoo/shared'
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
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="h-7 shrink-0 px-2 text-xs"
      onClick={() => addArtifactReferences(projectId, threadId, [path], false)}
    >
      {t('artifacts.addToChat')}
    </Button>
  )
}
