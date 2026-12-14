import type {
  Automation,
  AutomationCreator,
  AutomationRun,
  AutomationRunContext,
  AutomationRunStatus
} from '@cowoo/shared'

export interface AutomationRow {
  readonly id: string
  readonly project_id: string | null
  readonly name: string
  readonly prompt: string
  readonly agent_id: string | null
  readonly schedule: string
  readonly run_context: AutomationRunContext | null
  readonly thread_id: string | null
  readonly enabled: number
  readonly last_run_at: number | null
  readonly last_run_status: AutomationRunStatus | null
  readonly last_run_summary: string | null
  readonly next_run_at: number | null
  readonly created_by: AutomationCreator
  readonly created_at: number
  readonly updated_at: number
}

export interface AutomationRunRow {
  readonly id: string
  readonly automation_id: string
  readonly status: AutomationRunStatus
  readonly output: string
  readonly error_message: string | null
  readonly thread_id: string | null
  readonly started_at: number
  readonly completed_at: number | null
}

export function rowToAutomation(row: AutomationRow): Automation {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    prompt: row.prompt,
    agentId: row.agent_id,
    schedule: row.schedule,
    runContext: row.run_context,
    threadId: row.thread_id,
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at,
    lastRunStatus: row.last_run_status,
    lastRunSummary: row.last_run_summary,
    nextRunAt: row.next_run_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function rowToRun(row: AutomationRunRow): AutomationRun {
  return {
    id: row.id,
    automationId: row.automation_id,
    status: row.status,
    output: row.output,
    errorMessage: row.error_message,
    threadId: row.thread_id,
    startedAt: row.started_at,
    completedAt: row.completed_at
  }
}
