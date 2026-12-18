import type { ReactNode } from 'react'
import {
  agentPermissionModes,
  defaultAgentPermission,
  type Agent,
  type AgentPermissionMode
} from '@cowoo/shared'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { PermissionOptionLabel } from './PermissionOptionLabel'

export const menuSurfaceClass =
  'dropdown-max-height z-50 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl'
const menuRowClass =
  'flex min-h-7 cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1 text-[13px] outline-none data-[highlighted]:bg-accent data-[state=open]:bg-accent'

export function MenuSubmenu({
  label,
  children,
  modelPicker = false
}: {
  label: string
  children: ReactNode
  modelPicker?: boolean
}) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={menuRowClass}>
        <span className="truncate">{label}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent
          sideOffset={4}
          collisionPadding={8}
          className={
            modelPicker
              ? 'z-50 flex max-h-[min(17.5rem,var(--radix-popper-available-height,calc(100dvh-1rem)))] w-[min(21rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-border bg-popover p-0 text-popover-foreground shadow-xl'
              : `${menuSurfaceClass} min-w-36`
          }
        >
          {children}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  )
}

export function MenuChoice({ value, label }: { value: string; label: ReactNode }) {
  return (
    <DropdownMenu.RadioItem className={menuRowClass} value={value}>
      <span className="truncate">{label}</span>
      <DropdownMenu.ItemIndicator>
        <Check className="size-3.5 text-brand-text" />
      </DropdownMenu.ItemIndicator>
    </DropdownMenu.RadioItem>
  )
}

export type PermissionChange = (agent: Agent, mode: AgentPermissionMode | null) => void

export function PermissionMenu({
  agent,
  onPermission,
  nested = false
}: {
  agent: Agent
  onPermission: PermissionChange
  nested?: boolean
}) {
  const { t } = useTranslation()
  const autoApprove = useEngineSettingsStore(
    (s) => s.engineSettings[agent.engine]?.autoApprove ?? true
  )
  const engineDefault = useEngineSettingsStore(
    (s) => s.engines.find((entry) => entry.engine === agent.engine)?.defaultPermissionMode
  )
  const fallback = defaultAgentPermission(agent.engine, autoApprove, engineDefault)
  const selected = agent.permissionMode ?? fallback
  const modes = agentPermissionModes(agent.engine)
  const selectedLabel = t(`permissions.${selected}`)
  const choices = (
    <DropdownMenu.RadioGroup
      value={selected}
      onValueChange={(value) => {
        const mode = modes.find((candidate) => candidate === value)
        if (mode) onPermission(agent, mode === fallback ? null : mode)
      }}
    >
      {modes.map((mode) => (
        <MenuChoice
          key={mode}
          value={mode}
          label={<PermissionOptionLabel mode={mode} label={t(`permissions.${mode}`)} />}
        />
      ))}
    </DropdownMenu.RadioGroup>
  )
  if (nested) return <MenuSubmenu label={t('permissions.title')}>{choices}</MenuSubmenu>
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${agent.name} · ${t('permissions.title')} · ${selectedLabel}`}
          className="gap-1 text-muted-foreground"
        >
          {selectedLabel}
          <ChevronDown className="size-3" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          sideOffset={6}
          collisionPadding={8}
          className={menuSurfaceClass}
        >
          {choices}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
