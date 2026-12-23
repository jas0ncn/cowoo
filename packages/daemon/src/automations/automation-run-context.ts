import type { Automation, AutomationRunContext } from '@cowoo/shared'

export function resolveAutomationCreateRunContext(
  runContext: AutomationRunContext | undefined,
  threadId: string | null | undefined,
  callerThreadId: string
): { runContext: AutomationRunContext; threadId: string | null } {
  if (runContext === 'fixed_thread') {
    if (threadId === null) {
      throw new Error(
        'thread_id cannot be null for fixed_thread. Omit it to bind the current thread.'
      )
    }
    return { runContext, threadId: threadId ?? callerThreadId }
  }
  if (typeof threadId === 'string') {
    if (runContext === undefined) {
      throw new Error('Specify run_context: "fixed_thread" when providing thread_id.')
    }
    throw new Error('thread_id cannot be set when run_context is "new_thread".')
  }
  return { runContext: 'new_thread', threadId: null }
}

export function resolveAutomationUpdateRunContext(
  existing: Automation,
  runContext: AutomationRunContext | undefined,
  threadId: string | null | undefined,
  callerThreadId: string
): { runContext?: AutomationRunContext; threadId?: string | null } {
  if (runContext === 'new_thread') {
    if (typeof threadId === 'string') {
      throw new Error('thread_id cannot be set when run_context is "new_thread".')
    }
    return { runContext, threadId: null }
  }
  if (runContext === 'fixed_thread') {
    if (threadId === null) {
      throw new Error(
        'thread_id cannot be null for fixed_thread. Omit it to keep the existing target or bind the current thread.'
      )
    }
    return { runContext, threadId: threadId ?? existing.threadId ?? callerThreadId }
  }
  if (threadId === undefined) return {}
  if (existing.runContext === 'fixed_thread') {
    if (threadId === null) {
      throw new Error(
        'thread_id cannot be null for fixed_thread. Set run_context: "new_thread" to detach the thread.'
      )
    }
    return { threadId }
  }
  if (threadId !== null) {
    throw new Error(
      'Specify run_context: "fixed_thread" when setting thread_id on this automation.'
    )
  }
  return existing.runContext === 'new_thread' ? { threadId: null } : {}
}
