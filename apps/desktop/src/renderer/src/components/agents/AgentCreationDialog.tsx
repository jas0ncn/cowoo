import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useUiShellStore } from '@/state/ui-shell-store'
import { AgentProfileForm } from './AgentProfileForm'

export function AgentCreationDialog() {
  const { t } = useTranslation()
  const projectId = useUiShellStore((s) => s.agentCreationProjectId)
  const close = useUiShellStore((s) => s.closeAgentCreation)
  const [busy, setBusy] = useState(false)
  if (projectId === null) return null

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent
        showClose={!busy}
        className="flex max-h-[85vh] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0"
      >
        <header className="shrink-0 border-b border-border px-4 py-4 pr-12">
          <DialogTitle>{t('agent.createTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{t('agent.createDescription')}</DialogDescription>
        </header>
        <AgentProfileForm
          key={projectId}
          projectId={projectId}
          close={close}
          onBusyChange={setBusy}
        />
      </DialogContent>
    </Dialog>
  )
}
