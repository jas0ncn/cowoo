import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AgentConnectorPanel } from './AgentConnectorPanel'

export function AgentConnectorDialog() {
  const { t } = useTranslation()
  const target = useUiShellStore((s) => s.agentConnector)
  const closeAgentConnector = useUiShellStore((s) => s.closeAgentConnector)
  const agent = useWorkspaceStore(
    (s) =>
      target?.agent ??
      (target?.projectId
        ? s.agentsByProject[target.projectId]?.find((item) => item.id === target.agentId)
        : null)
  )

  const firstProjectId = useWorkspaceStore((s) => s.projects[0]?.id)

  if (!target || !agent) return null

  return (
    <Dialog open onOpenChange={(open) => !open && closeAgentConnector()}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col overflow-hidden p-0">
        <header className="shrink-0 space-y-1 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2.5">
            <AgentAvatar agent={agent} size="sm" />
            <span className="truncate">
              {agent.name} · {t('connectors.feishuBot', 'Feishu Bot')}
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'connectors.agentDialogDesc',
              'Connect a dedicated Feishu Bot for direct chat and independent group replies.'
            )}
          </DialogDescription>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <AgentConnectorPanel
            key={`${target.projectId}/${agent.id}`}
            agent={agent}
            currentProjectId={target.projectId ?? firstProjectId ?? ''}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
