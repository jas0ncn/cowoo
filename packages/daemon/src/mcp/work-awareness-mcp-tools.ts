import {
  COWOO_MCP_TOOL_NAMES,
  ListMyWorkToolInputSchema,
  ListProjectWorkToolInputSchema,
  ReadAgentThreadWorkToolInputSchema,
  ReadMyThreadWorkToolInputSchema
} from './cowoo-mcp-contract.js'
import type {
  CowooMcpCallerContext,
  CowooMcpExecutorDeps,
  CowooMcpToolResult
} from './cowoo-mcp-tool-executor.js'
import { isProjectManager } from './cowoo-mcp-caller.js'
import { listMyWork, listProjectWork } from '../orchestrator/agent-work-ledger.js'
import { readAgentThreadWork, readMyThreadWork } from '../orchestrator/agent-work-reader.js'

const WORK_AWARENESS_TOOL_NAMES = new Set<string>([
  COWOO_MCP_TOOL_NAMES.listMyWork,
  COWOO_MCP_TOOL_NAMES.readMyThreadWork,
  COWOO_MCP_TOOL_NAMES.listProjectWork,
  COWOO_MCP_TOOL_NAMES.readAgentThreadWork
])

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

/**
 * Handles the derived work-awareness tools. Returns `undefined` for any other tool so the
 * caller can continue dispatching.
 */
export function executeWorkAwarenessMcpTool(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  toolName: string,
  rawArgs: unknown
): CowooMcpToolResult | undefined {
  if (!WORK_AWARENESS_TOOL_NAMES.has(toolName)) return undefined

  switch (toolName) {
    case COWOO_MCP_TOOL_NAMES.listMyWork: {
      const parsed = ListMyWorkToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const result = listMyWork(deps.db, caller, {
        limit: parsed.data.limit ?? 10,
        includeArchived: parsed.data.include_archived ?? false
      })
      return textResult(JSON.stringify(result))
    }
    case COWOO_MCP_TOOL_NAMES.readMyThreadWork: {
      const parsed = ReadMyThreadWorkToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const result = readMyThreadWork(deps.db, caller, {
        threadId: parsed.data.thread_id,
        mode: parsed.data.mode,
        startMessage: parsed.data.start_message,
        limit: parsed.data.limit ?? 12
      })
      return textResult(result.text, !result.ok)
    }
    case COWOO_MCP_TOOL_NAMES.listProjectWork: {
      if (!isProjectManager(deps.db, caller)) {
        return textResult(
          'Only the current project coordinator may inspect project-wide work.',
          true
        )
      }
      const parsed = ListProjectWorkToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const result = listProjectWork(deps.db, caller, {
        limit: parsed.data.limit ?? 10,
        includeArchived: parsed.data.include_archived ?? false,
        agentId: parsed.data.agent_id
      })
      return textResult(JSON.stringify(result))
    }
    case COWOO_MCP_TOOL_NAMES.readAgentThreadWork: {
      if (!isProjectManager(deps.db, caller)) {
        return textResult(
          'Only the current project coordinator may inspect project-wide work.',
          true
        )
      }
      const parsed = ReadAgentThreadWorkToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const result = readAgentThreadWork(
        deps.db,
        { projectId: caller.projectId },
        {
          threadId: parsed.data.thread_id,
          agentId: parsed.data.agent_id,
          mode: parsed.data.mode,
          startMessage: parsed.data.start_message,
          limit: parsed.data.limit ?? 12
        }
      )
      return textResult(result.text, !result.ok)
    }
    default:
      return undefined
  }
}
