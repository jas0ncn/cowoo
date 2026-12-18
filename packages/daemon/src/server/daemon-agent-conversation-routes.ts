import type { Hono } from 'hono'
import { COWOO_MCP_TOOL_NAMES } from '../mcp/cowoo-mcp-contract.js'
import { DISCUSSION_MCP_TOOL_NAMES } from '../mcp/discussion-mcp-tools.js'
import { executeCowooMcpTool } from '../mcp/cowoo-mcp-tool-executor.js'
import { listProjectWork } from '../coordinator/work/agent-work-ledger.js'
import {
  buildExecutorDeps,
  parsePositiveIntQuery,
  requireAgentTurnCaller,
  toolResultToJsonResponse,
  type DaemonAgentRestDeps
} from './daemon-agent-rest-helpers.js'
import {
  readJsonBody,
  resolveAgentIdParam,
  resolveProjectIdParam,
  resolveThreadIdParam
} from './daemon-route-helpers.js'

export function registerAgentConversationRoutes(app: Hono, deps: DaemonAgentRestDeps): void {
  const executorDeps = () => buildExecutorDeps(deps)

  app.get('/api/threads/:threadId/publications', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const threadId = resolveThreadIdParam(c)
    const before = c.req.query('before') || undefined
    const isCrossThread = threadId !== auth.caller.threadId
    const toolName = isCrossThread
      ? COWOO_MCP_TOOL_NAMES.readThreadMessages
      : COWOO_MCP_TOOL_NAMES.readCurrentThreadMessages
    const args = isCrossThread
      ? { thread_id: threadId, ...(before ? { before } : {}) }
      : before
        ? { before }
        : {}
    const result = await executeCowooMcpTool(executorDeps(), auth.caller, toolName, args)
    return toolResultToJsonResponse(c, result)
  })

  app.post('/api/threads/:threadId/publications', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody<{
      text?: string
      replyTo?: string
      waitForHuman?: boolean
    }>(c)
    if (!body.ok) return body.response
    const threadId = resolveThreadIdParam(c)
    const idempotencyKey = c.req.header('idempotency-key')?.trim() || undefined
    const args: Record<string, unknown> = { text: body.data.text }
    if (threadId !== auth.caller.threadId) args.thread_id = threadId
    if (body.data.replyTo !== undefined) args.reply_to = body.data.replyTo
    if (body.data.waitForHuman !== undefined) args.wait_for_human = body.data.waitForHuman
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.sendMessage,
      args,
      idempotencyKey
    )
    return toolResultToJsonResponse(c, result)
  })

  app.post('/api/threads/:threadId/discussions', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody<{ topic?: string; participants?: string[] }>(c)
    if (!body.ok) return body.response
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      DISCUSSION_MCP_TOOL_NAMES.startDiscussion,
      {
        topic: body.data.topic,
        ...(body.data.participants ? { participants: body.data.participants } : {})
      },
      c.req.header('idempotency-key')?.trim() || undefined
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/discussions/active', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const before = c.req.query('before') || undefined
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      DISCUSSION_MCP_TOOL_NAMES.readDiscussion,
      {
        ...(before ? { before } : {}),
        ...(limit !== undefined ? { limit } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.post('/api/threads/:threadId/discussions/active/messages', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody<{ toAgent?: string; to_agent?: string; message?: string }>(c)
    if (!body.ok) return body.response
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      DISCUSSION_MCP_TOOL_NAMES.sendToPeer,
      {
        to_agent: body.data.toAgent ?? body.data.to_agent,
        message: body.data.message
      },
      c.req.header('idempotency-key')?.trim() || undefined
    )
    return toolResultToJsonResponse(c, result)
  })

  app.post('/api/threads/:threadId/discussions/active/close', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody<{ summary?: string }>(c)
    if (!body.ok) return body.response
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      DISCUSSION_MCP_TOOL_NAMES.closeDiscussion,
      { summary: body.data.summary },
      c.req.header('idempotency-key')?.trim() || undefined
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/projects/:projectId/agents/:agentId/work', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const includeArchived = c.req.query('includeArchived') === 'true'
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.listMyWork,
      {
        ...(limit !== undefined ? { limit } : {}),
        ...(includeArchived ? { include_archived: true } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/agents/:agentId/work', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const threadId = resolveThreadIdParam(c)
    const mode = c.req.query('mode') || undefined
    const startMessage = parsePositiveIntQuery(c.req.query('startMessage'))
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.readMyThreadWork,
      {
        thread_id: threadId,
        ...(mode ? { mode } : {}),
        ...(startMessage !== undefined ? { start_message: startMessage } : {}),
        ...(limit !== undefined ? { limit } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/projects/:projectId/work', async (c) => {
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const agentId = c.req.query('agentId') || undefined
    const includeArchived = c.req.query('includeArchived') === 'true'
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      const result = await executeCowooMcpTool(
        executorDeps(),
        principal.grant.caller,
        COWOO_MCP_TOOL_NAMES.listProjectWork,
        {
          ...(limit !== undefined ? { limit } : {}),
          ...(agentId ? { agent_id: agentId } : {}),
          ...(includeArchived ? { include_archived: true } : {})
        }
      )
      return toolResultToJsonResponse(c, result)
    }
    const projectId = resolveProjectIdParam(c)
    return c.json(
      listProjectWork(deps.db, { projectId }, { limit: limit ?? 10, includeArchived, agentId })
    )
  })

  // Keep import used cleanly when extended later.
  void resolveAgentIdParam
}
