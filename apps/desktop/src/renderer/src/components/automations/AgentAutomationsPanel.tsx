import type { Automation } from '@cowoo/shared'
import { Clock, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useAutomationsStore } from '@/state/automations-store'
import { AutomationCard } from './AutomationCard'
import { AutomationEditorDialog } from './AutomationEditorDialog'

export function AgentAutomationsPanel({
  projectId,
  agentId
}: {
  readonly projectId: string
  readonly agentId: string
}) {
  const { t } = useTranslation()
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Automation | null>(null)
  const automations = useAutomationsStore((s) => s.automations)
  const loading = useAutomationsStore((s) => s.loading)
  const loadAutomations = useAutomationsStore((s) => s.loadAutomations)

  useEffect(() => {
    void loadAutomations(projectId)
  }, [projectId, loadAutomations])

  const agentAutomations = automations.filter(
    (automation) => automation.agentId === agentId && automation.projectId === projectId
  )

  const openCreate = () => {
    setEditing(null)
    setEditorOpen(true)
  }

  const openEdit = (automation: Automation) => {
    setEditing(automation)
    setEditorOpen(true)
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t(
            'automations.agentDescription',
            'Recurring duties this agent owns. Each run wakes this agent in a thread.'
          )}
        </p>
        <Button type="button" size="sm" className="shrink-0" onClick={openCreate}>
          <Plus className="mr-1.5 size-3.5" />
          {t('automations.newButton', 'New Automation')}
        </Button>
      </div>

      {agentAutomations.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-10 text-center">
          <Clock className="size-6 text-muted-foreground/60" />
          <p className="text-sm font-medium text-foreground">
            {t('automations.emptyTitle', 'No automations yet')}
          </p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {t(
              'automations.agentEmptyDescription',
              'Add a routine such as a daily check or weekly summary.'
            )}
          </p>
        </div>
      ) : (
        agentAutomations.map((automation) => (
          <AutomationCard key={automation.id} automation={automation} onEdit={openEdit} />
        ))
      )}

      {loading && agentAutomations.length === 0 && (
        <p className="text-xs text-muted-foreground">{t('common.loading', 'Loading…')}</p>
      )}

      <AutomationEditorDialog
        open={editorOpen}
        projectId={projectId}
        agentId={agentId}
        editing={editing}
        onClose={() => setEditorOpen(false)}
      />
    </div>
  )
}
