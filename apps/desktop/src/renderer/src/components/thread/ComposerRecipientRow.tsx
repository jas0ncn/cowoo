import type { Agent } from '@cowoo/shared'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'

interface ComposerRecipientRowProps {
  readonly recipients: readonly Agent[]
  readonly agents: readonly Agent[]
  onAdd(agent: Agent): void
  onRemove(agentId: string): void
}

/** Explicit dispatcher targets. Body `@` mentions never wake agents on their own. */
export function ComposerRecipientRow({
  recipients,
  agents,
  onAdd,
  onRemove
}: ComposerRecipientRowProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const chosen = new Set(recipients.map((agent) => agent.id))
  const available = agents.filter((agent) => !chosen.has(agent.id))

  return (
    <div className="relative mb-1.5 flex flex-wrap items-center gap-1.5 pl-1">
      <span className="text-[11px] font-medium text-muted-foreground">
        {t('workspace.assignTo', 'Assign to')}
      </span>
      {recipients.map((agent) => (
        <span
          key={agent.id}
          className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-card py-0.5 pr-1 pl-1 text-xs font-medium text-foreground"
        >
          <AgentAvatar agent={agent} className="size-4 text-[9px]" />
          <span className="max-w-[9rem] truncate">{agent.name}</span>
          <button
            type="button"
            aria-label={t('workspace.removeAssignee', 'Remove {{name}}', { name: agent.name })}
            onClick={() => onRemove(agent.id)}
            className="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t('workspace.addAssignee', 'Add assignee')}
        disabled={available.length === 0}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
        className="size-5 rounded-full text-muted-foreground"
      >
        <Plus className="size-3.5" />
      </Button>
      {open && available.length > 0 && (
        <>
          <button
            type="button"
            aria-hidden
            className="fixed inset-0 z-20 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute -right-3 -left-3 bottom-full z-30 mb-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-floating">
            {available.map((agent) => (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  onAdd(agent)
                  setOpen(false)
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-accent"
              >
                <AgentAvatar agent={agent} className="size-4 text-[9px]" />
                <span className="shrink-0 truncate text-[13px] font-semibold text-foreground">
                  {agent.name}
                </span>
                <span className="truncate text-xs text-muted-foreground">{agent.scopeSummary}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
