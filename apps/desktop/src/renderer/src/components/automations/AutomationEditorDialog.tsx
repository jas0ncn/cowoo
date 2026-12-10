import { isThreadArchived, type Automation, type AutomationRunContext } from '@cowoo/shared'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { FormField } from '@/components/ui/form-field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useAutomationsStore } from '@/state/automations-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { initialAutomationForm, type AutomationFormState } from './automation-form-state'
import { AutomationScheduleField } from './AutomationScheduleField'

interface AutomationEditorDialogProps {
  readonly open: boolean
  readonly projectId: string
  readonly agentId: string
  readonly editing: Automation | null
  readonly onClose: () => void
}

export function AutomationEditorDialog({
  open,
  projectId,
  agentId,
  editing,
  onClose
}: AutomationEditorDialogProps) {
  const { t } = useTranslation()
  const createAutomation = useAutomationsStore((s) => s.createAutomation)
  const updateAutomation = useAutomationsStore((s) => s.updateAutomation)
  const threads = useWorkspaceStore((s) => s.threadsByProject[projectId])
  const loadProjectChildren = useWorkspaceStore((s) => s.loadProjectChildren)

  const [form, setForm] = useState<AutomationFormState>(() => initialAutomationForm(editing))
  const patchForm = useCallback(
    (patch: Partial<AutomationFormState>) => setForm((prev) => ({ ...prev, ...patch })),
    []
  )

  useEffect(() => {
    if (open) setForm(initialAutomationForm(editing))
  }, [open, editing])

  useEffect(() => {
    if (open) void loadProjectChildren(projectId)
  }, [open, projectId, loadProjectChildren])

  const threadOptions = (threads ?? []).filter(
    (thread) =>
      !isThreadArchived(thread) && (!thread.directAgentId || thread.directAgentId === agentId)
  )
  const needsThread = form.runContext === 'fixed_thread'
  const canSubmit = !needsThread || Boolean(form.threadId)

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // Portaled content still bubbles React events to any ancestor form.
    e.stopPropagation()
    if (!canSubmit) return
    patchForm({ saving: true, error: '' })
    try {
      const payload = {
        name: form.name.trim(),
        prompt: form.prompt.trim(),
        projectId,
        agentId,
        schedule: String(new FormData(e.currentTarget).get('schedule') ?? '').trim(),
        runContext: form.runContext,
        threadId: needsThread ? form.threadId : null
      }
      if (editing) await updateAutomation(editing.id, payload)
      else await createAutomation(payload)
      onClose()
    } catch (err) {
      patchForm({ saving: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl" onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t('automations.editTitle', 'Edit Automation')
              : t('automations.createTitle', 'New Automation')}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <FormField label={t('automations.nameLabel', 'Task Name')}>
            <Input
              required
              maxLength={120}
              value={form.name}
              onChange={(e) => patchForm({ name: e.target.value })}
              placeholder={t('automations.namePlaceholder')}
            />
          </FormField>

          <FormField label={t('automations.promptLabel', 'Instructions')}>
            <textarea
              required
              rows={10}
              value={form.prompt}
              onChange={(e) => patchForm({ prompt: e.target.value })}
              placeholder={t('automations.promptPlaceholder')}
              className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed text-foreground outline-none focus:ring-2 focus:ring-ring"
            />
          </FormField>

          <AutomationScheduleField initialValue={editing?.schedule ?? '0 9 * * *'} />

          <div className="grid gap-3 @sm:grid-cols-2">
            <FormField label={t('automations.runContextLabel', 'Run context')}>
              <Select
                value={form.runContext}
                onValueChange={(runContext) =>
                  patchForm({ runContext: runContext as AutomationRunContext })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new_thread">
                    {t('automations.newThread', 'Independent thread')}
                  </SelectItem>
                  <SelectItem value="fixed_thread">
                    {t('automations.fixedThread', 'Fixed thread')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </FormField>
            {needsThread && (
              <FormField label={t('automations.threadLabel', 'Target thread')}>
                <Select value={form.threadId} onValueChange={(threadId) => patchForm({ threadId })}>
                  <SelectTrigger>
                    <SelectValue placeholder={t('automations.chooseThread', 'Select a thread')} />
                  </SelectTrigger>
                  <SelectContent>
                    {threadOptions.map((thread) => (
                      <SelectItem key={thread.id} value={thread.id}>
                        {thread.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {needsThread
              ? t(
                  'automations.fixedThreadHint',
                  'Each run continues in the selected thread and wakes its owning agent.'
                )
              : t(
                  'automations.newThreadHint',
                  'Each run starts a new task thread, so you can follow up around that run.'
                )}
          </p>
          {needsThread && threadOptions.length === 0 && (
            <p className="text-xs text-destructive">
              {t('automations.noThreads', 'This project has no available thread yet.')}
            </p>
          )}
          {form.error && <p className="text-xs text-destructive">{form.error}</p>}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={form.saving || !canSubmit}>
              {editing ? t('common.save') : t('automations.createButton', 'Create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
