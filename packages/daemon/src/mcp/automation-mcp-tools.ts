import {
  AutomationRunContextSchema,
  CreateAutomationInputSchema,
  UpdateAutomationInputSchema,
  type Automation,
  type AutomationRunContext
} from '@cowoo/shared'
import { z } from 'zod'
import type { AutomationStore } from '../automations/automation-store.js'
import type { CowooMcpToolDefinition } from './cowoo-mcp-tool-catalog.js'

export const AUTOMATION_MCP_TOOL_NAMES = {
  listAutomations: 'list_automations',
  createAutomation: 'create_automation',
  updateAutomation: 'update_automation',
  deleteAutomation: 'delete_automation'
} as const

export const AUTOMATION_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: AUTOMATION_MCP_TOOL_NAMES.listAutomations,
    description:
      "List scheduled automations in the active project or across all projects, including each task's id, agentId, schedule, runContext, threadId, and enabled status.",
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        all_projects: {
          type: 'boolean',
          description:
            'When true, list automations across all projects instead of only the active project.'
        }
      }
    }
  },
  {
    name: AUTOMATION_MCP_TOOL_NAMES.createAutomation,
    description:
      'Create a scheduled automation for an active project agent. Use run_context="fixed_thread" for ongoing task follow-ups or recurring self-reminders in your direct chat. Omit thread_id to bind the current thread. Use run_context="new_thread" (default) for standalone tasks that open a fresh task thread on every run.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Short display name for the automation task.' },
        prompt: {
          type: 'string',
          description: 'Natural-language instruction executed on every scheduled run.'
        },
        schedule: {
          type: 'string',
          description:
            'Standard 5-field cron expression (e.g. "0 9 * * *", "*/30 * * * *", "0 9 * * 1-5") or macro (@hourly, @daily, @weekly).'
        },
        agent_id: {
          type: 'string',
          description: 'ID of the active project agent assigned to run the task.'
        },
        run_context: {
          type: 'string',
          enum: AutomationRunContextSchema.options,
          description:
            '"fixed_thread" continues in one thread. "new_thread" (default) starts a fresh task thread on every run.'
        },
        thread_id: {
          anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }],
          description:
            'Set a thread ID only with run_context="fixed_thread". Omit it to bind the current thread. Choose an active, visible task thread in this project or the target agent\'s own direct chat. For new_thread, omit this field or pass null.'
        },
        enabled: {
          type: 'boolean',
          description: 'Whether the automation starts enabled (default true).'
        }
      },
      required: ['name', 'prompt', 'schedule', 'agent_id']
    }
  },
  {
    name: AUTOMATION_MCP_TOOL_NAMES.updateAutomation,
    description:
      'Update a scheduled automation by id, switch between "new_thread" and "fixed_thread", or rebind a paused automation to a visible thread and re-enable it after its original thread was archived.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Automation task id.' },
        name: { type: 'string' },
        prompt: { type: 'string' },
        schedule: { type: 'string' },
        agent_id: {
          type: 'string',
          description: 'ID of the replacement agent in the active project.'
        },
        run_context: {
          type: 'string',
          enum: AutomationRunContextSchema.options,
          description:
            '"new_thread" clears the binding. "fixed_thread" uses thread_id when supplied, otherwise keeps the existing target or binds the current thread if there is no target.'
        },
        thread_id: {
          anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }],
          description:
            "Rebind a fixed_thread automation to an active, visible task thread in this project or the target agent's own direct chat. Pass null only when switching to new_thread or when the automation already uses new_thread."
        },
        enabled: { type: 'boolean' }
      },
      required: ['id']
    }
  },
  {
    name: AUTOMATION_MCP_TOOL_NAMES.deleteAutomation,
    description: 'Delete a scheduled automation task by id.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Automation task id to delete.' }
      },
      required: ['id']
    }
  }
]

const ThreadIdSchema = z.string().trim().min(1).nullable().optional()
const AutomationIdSchema = z.object({ id: z.string().trim().min(1) })
const ListSchema = z.strictObject({ all_projects: z.boolean().optional() })
const CreateSchema = z.strictObject({
  name: CreateAutomationInputSchema.shape.name,
  prompt: CreateAutomationInputSchema.shape.prompt,
  schedule: CreateAutomationInputSchema.shape.schedule,
  agent_id: CreateAutomationInputSchema.shape.agentId,
  run_context: AutomationRunContextSchema.optional(),
  thread_id: ThreadIdSchema,
  enabled: CreateAutomationInputSchema.shape.enabled
})
const UpdateSchema = z.strictObject({
  ...AutomationIdSchema.shape,
  name: UpdateAutomationInputSchema.shape.name,
  prompt: UpdateAutomationInputSchema.shape.prompt,
  schedule: UpdateAutomationInputSchema.shape.schedule,
  agent_id: UpdateAutomationInputSchema.shape.agentId,
  run_context: AutomationRunContextSchema.optional(),
  thread_id: ThreadIdSchema,
  enabled: UpdateAutomationInputSchema.shape.enabled
})
const DeleteSchema = z.strictObject(AutomationIdSchema.shape)

function resolveCreateRunContext(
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

function resolveUpdateRunContext(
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

function automationError(error: unknown) {
  return {
    content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
    isError: true
  } as const
}

export function isAutomationMcpTool(name: string): boolean {
  return Object.values(AUTOMATION_MCP_TOOL_NAMES).includes(
    name as (typeof AUTOMATION_MCP_TOOL_NAMES)[keyof typeof AUTOMATION_MCP_TOOL_NAMES]
  )
}

export function executeAutomationMcpTool(
  deps: {
    readonly automationStore?: AutomationStore
    readonly onAutomationUpdated?: (automation: Automation) => void
    readonly onAutomationDeleted?: (automationId: string) => void
  },
  caller: { readonly projectId: string; readonly threadId: string },
  toolName: string,
  rawArgs: unknown
): {
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }]
  readonly isError?: boolean
} {
  const store = deps.automationStore
  if (!store) {
    return automationError('Automation store is unavailable.')
  }

  switch (toolName) {
    case AUTOMATION_MCP_TOOL_NAMES.listAutomations: {
      const parsed = ListSchema.safeParse(rawArgs ?? {})
      if (!parsed.success) {
        return automationError(`Invalid arguments: ${parsed.error.message}`)
      }
      const list = store.list(parsed.data.all_projects ? undefined : caller.projectId)
      return { content: [{ type: 'text', text: JSON.stringify({ automations: list }, null, 2) }] }
    }
    case AUTOMATION_MCP_TOOL_NAMES.createAutomation: {
      const parsed = CreateSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return automationError(`Invalid arguments: ${parsed.error.message}`)
      }
      const { agent_id, run_context, thread_id, ...fields } = parsed.data
      let created: Automation
      try {
        created = store.create({
          ...fields,
          ...resolveCreateRunContext(run_context, thread_id, caller.threadId),
          projectId: caller.projectId,
          agentId: agent_id,
          createdBy: 'agent'
        })
      } catch (error) {
        return automationError(error)
      }
      deps.onAutomationUpdated?.(created)
      return { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] }
    }
    case AUTOMATION_MCP_TOOL_NAMES.updateAutomation: {
      const target = AutomationIdSchema.safeParse(rawArgs)
      if (!target.success) {
        return automationError(`Invalid arguments: ${target.error.message}`)
      }
      const { id } = target.data
      const existing = store.get(id)
      if (!existing || existing.projectId !== caller.projectId) {
        return automationError(`Automation not found: ${id}`)
      }
      const parsed = UpdateSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return automationError(`Invalid arguments: ${parsed.error.message}`)
      }
      const { id: _, agent_id, run_context, thread_id, ...fields } = parsed.data
      let updated: Automation | null
      try {
        updated = store.update(id, {
          ...fields,
          ...resolveUpdateRunContext(existing, run_context, thread_id, caller.threadId),
          agentId: agent_id
        })
      } catch (error) {
        return automationError(error)
      }
      if (!updated) {
        return automationError(`Automation not found: ${id}`)
      }
      deps.onAutomationUpdated?.(updated)
      return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] }
    }
    case AUTOMATION_MCP_TOOL_NAMES.deleteAutomation: {
      const parsed = DeleteSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return automationError(`Invalid arguments: ${parsed.error.message}`)
      }
      if (!store.delete(parsed.data.id)) {
        return automationError(`Automation not found: ${parsed.data.id}`)
      }
      deps.onAutomationDeleted?.(parsed.data.id)
      return { content: [{ type: 'text', text: `Deleted automation ${parsed.data.id}.` }] }
    }
    default:
      return automationError(`Unknown automation tool: ${toolName}`)
  }
}
