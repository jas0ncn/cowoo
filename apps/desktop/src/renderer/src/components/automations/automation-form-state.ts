import type { Automation, AutomationRunContext } from '@cowoo/shared'

export interface AutomationFormState {
  readonly name: string
  readonly prompt: string
  readonly runContext: AutomationRunContext
  readonly threadId: string
  readonly saving: boolean
  readonly error: string
}

export function initialAutomationForm(editing: Automation | null): AutomationFormState {
  return {
    name: editing?.name ?? '',
    prompt: editing?.prompt ?? '',
    runContext: editing?.runContext ?? 'new_thread',
    threadId: editing?.threadId ?? '',
    saving: false,
    error: ''
  }
}
