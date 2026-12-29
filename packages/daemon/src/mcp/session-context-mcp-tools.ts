import { isWooScope } from '../woo/woo-identity.js'
import { wooRole } from '../woo/woo-access.js'
import { rowToAgent, type AgentRow } from '../db/row-mappers.js'
import {
  COWOO_MCP_TOOL_NAMES,
  ReadSessionContextToolInputSchema,
  SearchSessionContextToolInputSchema
} from './cowoo-mcp-contract.js'
import {
  executeCowooMcpTool,
  type CowooMcpCallerContext,
  type CowooMcpExecutorDeps,
  type CowooMcpToolResult
} from './cowoo-mcp-tool-executor.js'

function isSessionContextMcpTool(toolName: string): boolean {
  return (
    toolName === COWOO_MCP_TOOL_NAMES.readSessionContext ||
    toolName === COWOO_MCP_TOOL_NAMES.searchSessionContext
  )
}

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

export async function executeCowooMcpToolAsync(
  deps: CowooMcpExecutorDeps,
  caller: CowooMcpCallerContext,
  toolName: string,
  rawArgs: unknown,
  invocationId?: string
): Promise<CowooMcpToolResult> {
  if (!isSessionContextMcpTool(toolName)) {
    return executeCowooMcpTool(deps, caller, toolName, rawArgs, invocationId)
  }
  const row = deps.db
    .prepare('SELECT * FROM agents WHERE id = ? AND archived_at IS NULL')
    .get(caller.agentId) as AgentRow | undefined
  const callerAgent = row ? rowToAgent(row) : null
  if (!callerAgent) return textResult(`Unknown caller agent: ${caller.agentId}`, true)
  if (isWooScope(caller)) {
    if (wooRole(deps.db, caller) !== 'owner')
      return textResult('Access denied for this Woo turn.', true)
  } else if (callerAgent.scope !== 'global' && callerAgent.projectId !== caller.projectId) {
    return textResult('Caller agent does not belong to the active project.', true)
  }
  if (!deps.sessionContextService) {
    return textResult('Session context service is unavailable.', true)
  }
  if (toolName === COWOO_MCP_TOOL_NAMES.readSessionContext) {
    const parsed = ReadSessionContextToolInputSchema.safeParse(rawArgs)
    if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
    const res = await deps.sessionContextService.executeReadSessionContext(caller, parsed.data)
    return textResult(res.text, !res.ok)
  }
  const parsed = SearchSessionContextToolInputSchema.safeParse(rawArgs)
  if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
  const res = await deps.sessionContextService.executeSearchSessionContext(caller, parsed.data)
  return textResult(res.text, !res.ok)
}
