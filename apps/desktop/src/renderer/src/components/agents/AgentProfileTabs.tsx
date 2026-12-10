import { Brain, Clock, FileText, Plug, Sparkles } from 'lucide-react'
import { Tabs } from 'radix-ui'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAutomationsPanel } from '@/components/automations/AgentAutomationsPanel'
import { cn } from '@/lib/class-names'
import { AgentMemoryPanel } from './AgentMemoryPanel'
import { AgentSkillsPanel } from './AgentSkillsPanel'

// Shared with the basic-info block so every column edge lines up.
export const PROFILE_COLUMN = 'mx-auto w-full max-w-3xl'
const panelClass = 'min-h-0 flex-1 data-[state=inactive]:hidden'

export function AgentProfileTabs({
  projectId,
  agentId,
  identity,
  setIdentity,
  connector
}: {
  readonly projectId: string
  readonly agentId: string
  readonly identity: string
  readonly setIdentity: (value: string) => void
  readonly connector?: ReactNode
}) {
  const { t } = useTranslation()
  const tabs = [
    { value: 'identity', label: t('agent.tabIdentity', 'Identity'), icon: FileText },
    { value: 'memory', label: t('agent.tabMemory', 'Memory'), icon: Brain },
    { value: 'skills', label: t('agent.tabSkills', 'Skills'), icon: Sparkles },
    { value: 'automations', label: t('agent.tabAutomations', 'Automations'), icon: Clock },
    ...(connector
      ? [{ value: 'connectors', label: t('settings.connectorsNav', 'Connectors'), icon: Plug }]
      : [])
  ]

  return (
    <Tabs.Root defaultValue="identity" className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <Tabs.List
        aria-label={t('agent.profileDocuments')}
        className="mx-auto flex max-w-full shrink-0 gap-0.5 overflow-x-auto rounded-lg bg-muted/70 p-1"
      >
        {tabs.map(({ value, label, icon: Icon }) => (
          <Tabs.Trigger key={value} value={value} asChild>
            <button
              type="button"
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3.5 text-xs font-medium transition',
                'text-muted-foreground hover:text-foreground',
                'data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs'
              )}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {label}
            </button>
          </Tabs.Trigger>
        ))}
      </Tabs.List>

      <Tabs.Content value="identity" className={cn(panelClass, 'flex flex-col')}>
        <textarea
          aria-label="IDENTITY.md"
          className="min-h-64 flex-1 resize-none rounded-lg bg-muted/40 p-3 font-mono text-xs leading-relaxed focus-visible:outline-2 focus-visible:outline-ring"
          value={identity}
          onChange={(e) => setIdentity(e.target.value)}
        />
      </Tabs.Content>
      {/* forceMount keeps the memory editor's pending autosave alive across tab switches. */}
      <Tabs.Content value="memory" forceMount className={cn(panelClass, 'flex min-h-80 flex-col')}>
        <AgentMemoryPanel agentId={agentId} projectId={projectId} />
      </Tabs.Content>
      <Tabs.Content value="skills" className={cn(panelClass, 'flex min-h-80 flex-col')}>
        <AgentSkillsPanel agentId={agentId} />
      </Tabs.Content>
      <Tabs.Content value="automations" className={cn(panelClass, PROFILE_COLUMN)}>
        <AgentAutomationsPanel projectId={projectId} agentId={agentId} />
      </Tabs.Content>
      {connector && (
        <Tabs.Content value="connectors" className={cn(panelClass, PROFILE_COLUMN)}>
          {connector}
        </Tabs.Content>
      )}
    </Tabs.Root>
  )
}
