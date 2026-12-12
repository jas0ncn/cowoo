import type { Agent, Project } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useUiShellStore } from '@/state/ui-shell-store'

export function AddAgentBotDialog({
  agents,
  projectsById,
  onClose
}: {
  readonly agents: readonly Agent[]
  readonly projectsById: ReadonlyMap<string, Project>
  onClose(): void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('connectors.addAgentBot', 'Add Agent Bot')}</DialogTitle>
          <DialogDescription>
            {t('connectors.selectAgent', 'Choose an active agent to connect via QR.')}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[55vh] divide-y divide-border overflow-y-auto">
          {agents.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t('connectors.noUnboundAgents', 'No active agents are available to bind.')}
            </p>
          )}
          {agents.map((agent) => (
            <div key={agent.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <AgentAvatar agent={agent} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">@{agent.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {agent.projectId
                      ? projectsById.get(agent.projectId)?.name
                      : t('connectors.globalAgentScope', 'Global')}
                  </p>
                </div>
              </div>
              <Button
                size="xs"
                onClick={() => {
                  onClose()
                  useUiShellStore.getState().openAgentConnector(agent.projectId, agent.id, agent)
                }}
              >
                {t('connectors.bindViaQr', 'Bind via QR')}
              </Button>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
