import type { MessageStep, TurnActivity } from './message-schema.js'
import { isCommandTool } from './tool-command.js'

export function createTurnActivity(): TurnActivity {
  return { explored: 0, edits: 0, commands: 0, memoryUpdated: false, memoryFailed: false, other: 0 }
}

export function recordTurnTool(
  activity: TurnActivity,
  name: string,
  status: 'running' | 'ok' | 'error'
): void {
  const tool = name.toLowerCase()
  if (tool.includes('update_identity') || tool.includes('write_memory')) {
    activity.memoryUpdated ||= status === 'ok'
    activity.memoryFailed ||= status === 'error'
  } else if (status !== 'running') {
    return
  } else if (['read', 'view_file', 'read_file', 'glob', 'grep', 'ls', 'list_dir'].includes(tool)) {
    activity.explored++
  } else if (['edit', 'write', 'multiedit', 'filechange'].includes(tool)) {
    activity.edits++
  } else if (isCommandTool(tool)) {
    activity.commands++
  } else {
    activity.other++
  }
}

export function summarizeTurnSteps(steps: readonly MessageStep[]): TurnActivity {
  const summary = createTurnActivity()
  for (const step of steps) {
    if (step.kind !== 'tool') continue
    recordTurnTool(summary, step.name, 'running')
    if (step.status !== 'running') recordTurnTool(summary, step.name, step.status)
  }
  return summary
}
