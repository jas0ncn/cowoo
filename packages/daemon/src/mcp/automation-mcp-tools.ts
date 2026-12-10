import {
  CreateAutomationInputSchema,
  UpdateAutomationInputSchema,
  type Automation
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
    description: 'List scheduled automation tasks in Cowoo.',
    inputSchema: {
      type: 'object',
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
    description: 'Create a scheduled automation task for a specified agent in the active project.',
    inputSchema: {
      type: 'object',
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
    description: 'Update an existing automation task by id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Automation task id.' },
        name: { type: 'string' },
        prompt: { type: 'string' },
        schedule: { type: 'string' },
        agent_id: {
          type: 'string',
          description: 'ID of the replacement agent in the active project.'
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
      properties: {
        id: { type: 'string', description: 'Automation task id to delete.' }
      },
      required: ['id']
    }
  }
]

const ListSchema = z.object({ all_projects: z.boolean().optional() })
const CreateSchema = CreateAutomationInputSchema.omit({
  projectId: true,
  agentId: true,
  createdBy: true
}).extend({
  agent_id: CreateAutomationInputSchema.shape.agentId
})
const UpdateSchema = UpdateAutomationInputSchema.omit({ projectId: true, agentId: true }).extend({
  id: z.string().min(1),
  agent_id: UpdateAutomationInputSchema.shape.agentId
})
const DeleteSchema = z.object({ id: z.string().min(1) })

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
  caller: { readonly projectId: string },
  toolName: string,
  rawArgs: unknown
): {
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }]
  readonly isError?: boolean
} {
  const store = deps.automationStore
  if (!store) {
    return { content: [{ type: 'text', text: 'Automation store is unavailable.' }], isError: true }
  }

  switch (toolName) {
    case AUTOMATION_MCP_TOOL_NAMES.listAutomations: {
      const parsed = ListSchema.safeParse(rawArgs ?? {})
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.message}` }],
          isError: true
        }
      }
      const list = store.list(parsed.data.all_projects ? undefined : caller.projectId)
      return { content: [{ type: 'text', text: JSON.stringify({ automations: list }, null, 2) }] }
    }
    case AUTOMATION_MCP_TOOL_NAMES.createAutomation: {
      const parsed = CreateSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.message}` }],
          isError: true
        }
      }
      const { agent_id, ...fields } = parsed.data
      const created = store.create({
        ...fields,
        projectId: caller.projectId,
        agentId: agent_id,
        createdBy: 'agent'
      })
      deps.onAutomationUpdated?.(created)
      return { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] }
    }
    case AUTOMATION_MCP_TOOL_NAMES.updateAutomation: {
      const parsed = UpdateSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.message}` }],
          isError: true
        }
      }
      const { id, agent_id, ...fields } = parsed.data
      const existing = store.get(id)
      const updated =
        existing?.projectId === caller.projectId
          ? store.update(id, { ...fields, agentId: agent_id })
          : null
      if (!updated) {
        return {
          content: [{ type: 'text', text: `Automation not found: ${parsed.data.id}` }],
          isError: true
        }
      }
      deps.onAutomationUpdated?.(updated)
      return { content: [{ type: 'text', text: JSON.stringify(updated, null, 2) }] }
    }
    case AUTOMATION_MCP_TOOL_NAMES.deleteAutomation: {
      const parsed = DeleteSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return {
          content: [{ type: 'text', text: `Invalid arguments: ${parsed.error.message}` }],
          isError: true
        }
      }
      if (!store.delete(parsed.data.id)) {
        return {
          content: [{ type: 'text', text: `Automation not found: ${parsed.data.id}` }],
          isError: true
        }
      }
      deps.onAutomationDeleted?.(parsed.data.id)
      return { content: [{ type: 'text', text: `Deleted automation ${parsed.data.id}.` }] }
    }
    default:
      return {
        content: [{ type: 'text', text: `Unknown automation tool: ${toolName}` }],
        isError: true
      }
  }
}
