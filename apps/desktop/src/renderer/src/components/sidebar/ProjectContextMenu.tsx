import type { Project } from '@cowoo/shared'
import { Archive, Pencil, Plug, Settings2, Trash2 } from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { ProjectActionDialog, type ProjectAction } from '@/components/projects/ProjectActionDialog'
import { useConnectorsStore } from '@/state/connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { cn } from '@/lib/class-names'

export function ProjectContextMenu({
  project,
  children
}: {
  project: Project
  children: ReactElement
}) {
  const { t } = useTranslation()
  const isConnectorBound = useConnectorsStore(
    (state) =>
      state.providers.feishu?.bindings.some(
        (binding) => binding.scope === 'project' && binding.projectId === project.id
      ) ?? false
  )
  const [action, setAction] = useState<ProjectAction | null>(null)
  const primaryItems = [
    ['edit', Settings2],
    ['rename', Pencil],
    ['archive', Archive]
  ] as const
  return (
    <>
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content
            collisionPadding={8}
            className="z-50 min-w-36 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
          >
            {primaryItems.map(([id, Icon]) => (
              <ContextMenu.Item
                key={id}
                className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent"
                onSelect={() =>
                  id === 'edit'
                    ? useUiShellStore.getState().openEditProject(project.id)
                    : setAction(id)
                }
              >
                <Icon className="size-3.5" />
                {t(id === 'edit' ? 'sidebar.editProject' : `project.${id}`)}
              </ContextMenu.Item>
            ))}
            <ContextMenu.Separator className="mx-1 my-1 h-px bg-border" />
            <ContextMenu.Item
              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent"
              onSelect={() => useUiShellStore.getState().openProjectConnector(project.id)}
            >
              <Plug className="size-3.5" />
              {isConnectorBound
                ? t('connectors.feishuTopicGroup', 'Feishu Topic Group')
                : t('connectors.createFeishuTopicGroup', 'Create Feishu Topic Group')}
            </ContextMenu.Item>
            <ContextMenu.Separator className="mx-1 my-1 h-px bg-border" />
            <ContextMenu.Item
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-destructive outline-none data-[highlighted]:bg-destructive/10'
              )}
              onSelect={() => setAction('delete')}
            >
              <Trash2 className="size-3.5" />
              {t('project.delete')}
            </ContextMenu.Item>
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
      {action && (
        <ProjectActionDialog action={action} project={project} onClose={() => setAction(null)} />
      )}
    </>
  )
}
