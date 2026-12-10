import { Plug } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ProjectConnectorPanel } from './ProjectConnectorPanel'

export function ProjectConnectorDialog() {
  const { t } = useTranslation()
  const projectId = useUiShellStore((s) => s.projectConnectorId)
  const closeProjectConnector = useUiShellStore((s) => s.closeProjectConnector)
  const project = useWorkspaceStore((s) =>
    projectId ? (s.projects.find((item) => item.id === projectId) ?? null) : null
  )

  if (!projectId || !project) return null

  return (
    <Dialog open onOpenChange={(open) => !open && closeProjectConnector()}>
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col overflow-hidden p-0">
        <header className="shrink-0 space-y-1 border-b border-border px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2">
            <Plug className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">
              {project.name} · {t('settings.connectorsNav', 'Connectors')}
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'connectors.projectDialogDesc',
              'Connect a Feishu topic-message group to sync threads in this project.'
            )}
          </DialogDescription>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ProjectConnectorPanel
            key={project.id}
            projectId={project.id}
            projectName={project.name}
            onBeforeOpenSettings={closeProjectConnector}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
