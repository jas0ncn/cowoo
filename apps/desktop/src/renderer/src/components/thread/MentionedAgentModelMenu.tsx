import type { Agent } from '@cowoo/shared'
import { ChevronDown } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { ModelPickerContent } from '@/components/agents/ModelPickerContent'
import { modelReasoningControl } from '@/components/agents/model-reasoning'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import {
  composerReasoningModel,
  setComposerEffort,
  useComposerEfforts
} from '@/state/composer-reasoning'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import {
  MenuSubmenu,
  menuSurfaceClass,
  PermissionMenu,
  type PermissionChange
} from './PermissionMenu'

type AgentModelChange = (agent: Agent, model: string | null) => void

function AgentOptionDropdown({
  agent,
  draftKey,
  onChange,
  onPermission
}: {
  agent: Agent
  draftKey: string
  onChange: AgentModelChange
  onPermission: PermissionChange
}) {
  const { t } = useTranslation()
  const catalog = useEngineSettingsStore((s) => s.modelCatalogs[agent.engine])
  const engineDefault = useEngineSettingsStore(
    (s) => s.engineSettings[agent.engine]?.defaultModel ?? null
  )
  const engineReasoning = useEngineSettingsStore(
    (s) => s.engineSettings[agent.engine]?.defaultReasoning
  )
  const defaultModel = engineDefault ?? catalog?.defaultModel
  const { model, key } = composerReasoningModel(agent, catalog, draftKey, engineDefault)
  const chosen = useComposerEfforts((s) => s[key])
  const effectiveCatalog = catalog
    ? { ...catalog, defaultModel: defaultModel ?? null }
    : engineDefault
      ? { engine: agent.engine, defaultModel: engineDefault, models: [] }
      : undefined
  const reasoning = modelReasoningControl(
    agent.engine,
    agent.model,
    effectiveCatalog,
    chosen && model ? { model: model.id, effort: chosen } : null,
    [agent.reasoning, engineReasoning],
    (value) => setComposerEffort(key, value?.effort)
  )
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`@${agent.name}`}
          className="h-7 max-w-36 gap-1.5 px-2 text-[13px] font-medium text-muted-foreground hover:text-foreground"
        >
          <AgentAvatar agent={agent} className="size-4 shrink-0" />
          <span className="truncate">{agent.name}</span>
          <ChevronDown className="size-3 shrink-0 opacity-70" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className={`${menuSurfaceClass} min-w-36`}
        >
          <MenuSubmenu label={t('agent.modelLabel')} modelPicker>
            <ModelPickerContent
              value={agent.model}
              catalog={effectiveCatalog}
              engine={agent.engine}
              reasoning={reasoning}
              menuMode
              onSelect={(value) => onChange(agent, value)}
            />
          </MenuSubmenu>
          <PermissionMenu nested agent={agent} onPermission={onPermission} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function MentionedAgentModelMenu({
  agents,
  draftKey,
  onChange,
  onPermission
}: {
  agents: readonly Agent[]
  draftKey: string
  onChange: AgentModelChange
  onPermission: PermissionChange
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {agents.map((agent) => (
        <AgentOptionDropdown
          key={agent.id}
          agent={agent}
          onPermission={onPermission}
          draftKey={draftKey}
          onChange={onChange}
        />
      ))}
    </div>
  )
}
