import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Hono } from 'hono'
import {
  BROWSER_MCP_TOOL_NAMES,
  executeBrowserMcpTool,
  type BrowserMcpCallResult
} from '../mcp/browser-mcp-tools.js'
import { CONNECTOR_MCP_TOOL_NAMES } from '../mcp/connector-mcp-tools.js'
import { COWOO_MCP_TOOL_NAMES } from '../mcp/cowoo-mcp-contract.js'
import { executeCowooMcpTool } from '../mcp/cowoo-mcp-tool-executor.js'
import { executeNativeGroupHistoryTool } from '../mcp/native-group-history-mcp-tools.js'
import { executeCowooMcpToolAsync } from '../mcp/session-context-mcp-tools.js'
import { threadNotesDir } from '../paths/cowoo-paths.js'
import {
  buildExecutorDeps,
  parsePositiveIntQuery,
  requireAgentTurnCaller,
  toolResultToJsonResponse,
  type DaemonAgentRestDeps
} from './daemon-agent-rest-helpers.js'
import { registerAgentConversationRoutes } from './daemon-agent-conversation-routes.js'
import { readJsonBody } from './daemon-route-helpers.js'

async function formatBrowserResponse(
  c: Parameters<typeof toolResultToJsonResponse>[0],
  result: BrowserMcpCallResult,
  options: { format?: string; paths: DaemonAgentRestDeps['paths']; threadId: string }
): Promise<Response> {
  if (result.isError) {
    const text = result.content
      .filter((item): item is { type: 'text'; text: string } => item.type === 'text')
      .map((item) => item.text)
      .join('\n')
    const status = text.toLowerCase().includes('denied') ? 403 : 400
    return c.json({ error: text }, status)
  }
  const image = result.content.find(
    (item): item is { type: 'image'; data: string; mimeType: string } => item.type === 'image'
  )
  if (image) {
    if (options.format === 'mcp') {
      return c.json({ type: 'image', data: image.data, mimeType: image.mimeType })
    }
    const dir = join(threadNotesDir(options.paths, options.threadId), 'browser-screenshots')
    await mkdir(dir, { recursive: true })
    const ext = image.mimeType === 'image/jpeg' ? 'jpg' : 'png'
    const filePath = join(dir, `${randomUUID()}.${ext}`)
    await writeFile(filePath, Buffer.from(image.data, 'base64'))
    return c.json({ path: filePath, mimeType: image.mimeType })
  }
  const text = result.content
    .filter((item): item is { type: 'text'; text: string } => item.type === 'text')
    .map((item) => item.text)
    .join('\n')
  try {
    return c.json(JSON.parse(text))
  } catch {
    return c.json({ text })
  }
}

export function registerAgentCapabilityRoutes(app: Hono, deps: DaemonAgentRestDeps): void {
  const executorDeps = () => buildExecutorDeps(deps)

  app.get('/api/threads/:threadId/attachments', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.listThreadAttachments,
      {}
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/attachments/:attachmentId/lines', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const startLine = parsePositiveIntQuery(c.req.query('startLine'))
    const maxLines = parsePositiveIntQuery(c.req.query('maxLines'))
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.readThreadAttachment,
      {
        attachment_id: c.req.param('attachmentId'),
        ...(startLine !== undefined ? { start_line: startLine } : {}),
        ...(maxLines !== undefined ? { max_lines: maxLines } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/attachments/:attachmentId/search', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const query = c.req.query('query') ?? ''
    const caseSensitive = c.req.query('caseSensitive') === 'true'
    const maxMatches = parsePositiveIntQuery(c.req.query('maxMatches'))
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.searchThreadAttachment,
      {
        attachment_id: c.req.param('attachmentId'),
        query,
        ...(caseSensitive ? { case_sensitive: true } : {}),
        ...(maxMatches !== undefined ? { max_matches: maxMatches } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/session-context', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const startTurn = parsePositiveIntQuery(c.req.query('startTurn'))
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const result = await executeCowooMcpToolAsync(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.readSessionContext,
      {
        session_ref: c.req.query('sessionRef') ?? '',
        ...(c.req.query('mode') ? { mode: c.req.query('mode') } : {}),
        ...(startTurn !== undefined ? { start_turn: startTurn } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...(c.req.query('includeToolOutput') === 'true' ? { include_tool_output: true } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/session-context/search', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const result = await executeCowooMcpToolAsync(
      executorDeps(),
      auth.caller,
      COWOO_MCP_TOOL_NAMES.searchSessionContext,
      {
        session_ref: c.req.query('sessionRef') ?? '',
        query: c.req.query('query') ?? '',
        ...(limit !== undefined ? { limit } : {})
      }
    )
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/channel-history', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const result = await executeNativeGroupHistoryTool({
      manager: deps.connectorManager,
      paths: deps.paths,
      caller: auth.caller,
      activeBotId: deps.getActiveTurnOrigin?.(auth.caller)?.nativeGroupBotId,
      name: 'read_channel_history',
      args: {
        ...(limit !== undefined ? { limit } : {}),
        ...(c.req.query('cursor') ? { cursor: c.req.query('cursor') } : {}),
        ...(c.req.query('scope') ? { scope: c.req.query('scope') } : {})
      }
    })
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/channel-history/messages/:messageId', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const result = await executeNativeGroupHistoryTool({
      manager: deps.connectorManager,
      paths: deps.paths,
      caller: auth.caller,
      activeBotId: deps.getActiveTurnOrigin?.(auth.caller)?.nativeGroupBotId,
      name: 'read_channel_message',
      args: {
        message_id: c.req.param('messageId'),
        download_attachments: c.req.query('downloadAttachments') === 'true'
      }
    })
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/threads/:threadId/channel-history/search', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const limit = parsePositiveIntQuery(c.req.query('limit'))
    const result = await executeNativeGroupHistoryTool({
      manager: deps.connectorManager,
      paths: deps.paths,
      caller: auth.caller,
      activeBotId: deps.getActiveTurnOrigin?.(auth.caller)?.nativeGroupBotId,
      name: 'search_channel_history',
      args: {
        query: c.req.query('query') ?? '',
        ...(limit !== undefined ? { limit } : {})
      }
    })
    return toolResultToJsonResponse(c, result)
  })

  app.get('/api/connectors/:provider/setup-guide', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const result = await executeCowooMcpTool(
      executorDeps(),
      auth.caller,
      CONNECTOR_MCP_TOOL_NAMES.getConnectorSetupGuide,
      { provider: c.req.param('provider') }
    )
    return toolResultToJsonResponse(c, result)
  })

  const runBrowserTool = async (
    c: Parameters<typeof toolResultToJsonResponse>[0],
    toolName: string,
    args: unknown
  ): Promise<Response> => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    if (!deps.browserStore || !deps.browserBridge) {
      return c.json({ error: 'Cowoo browser is not configured.' }, 400)
    }
    const result = await executeBrowserMcpTool(
      {
        browserStore: deps.browserStore,
        dispatchCommand: (command) => deps.browserBridge!.dispatch(command, auth.caller),
        requestBrowseApproval: (caller, url) =>
          deps.requestLocalApproval
            ? deps.requestLocalApproval({
                threadId: caller.threadId,
                messageId: caller.sourceMessageId,
                agentId: caller.agentId,
                title: 'Allow browser navigation',
                action: 'browser_open',
                detail: url
              })
            : Promise.resolve('deny')
      },
      auth.caller,
      toolName,
      args
    )
    return formatBrowserResponse(c, result, {
      format: c.req.query('format'),
      paths: deps.paths,
      threadId: auth.caller.threadId
    })
  }

  app.get('/api/browser/tabs', (c) => runBrowserTool(c, BROWSER_MCP_TOOL_NAMES.listTabs, {}))
  app.post('/api/browser/open', async (c) => {
    const body = await readJsonBody<{ url?: string; tabId?: string }>(c)
    if (!body.ok) return body.response
    return runBrowserTool(c, BROWSER_MCP_TOOL_NAMES.open, {
      url: body.data.url,
      ...(body.data.tabId ? { tab_id: body.data.tabId } : {})
    })
  })
  app.get('/api/browser/page', (c) =>
    runBrowserTool(
      c,
      BROWSER_MCP_TOOL_NAMES.readPage,
      c.req.query('tabId') ? { tab_id: c.req.query('tabId') } : {}
    )
  )
  app.post('/api/browser/click', async (c) => {
    const body = await readJsonBody<{ selector?: string; tabId?: string }>(c)
    if (!body.ok) return body.response
    return runBrowserTool(c, BROWSER_MCP_TOOL_NAMES.click, {
      selector: body.data.selector,
      ...(body.data.tabId ? { tab_id: body.data.tabId } : {})
    })
  })
  app.post('/api/browser/fill', async (c) => {
    const body = await readJsonBody<{ selector?: string; value?: string; tabId?: string }>(c)
    if (!body.ok) return body.response
    return runBrowserTool(c, BROWSER_MCP_TOOL_NAMES.fill, {
      selector: body.data.selector,
      value: body.data.value,
      ...(body.data.tabId ? { tab_id: body.data.tabId } : {})
    })
  })
  app.post('/api/browser/screenshot', (c) =>
    runBrowserTool(
      c,
      BROWSER_MCP_TOOL_NAMES.screenshot,
      c.req.query('tabId') ? { tab_id: c.req.query('tabId') } : {}
    )
  )
  app.get('/api/browser/console-logs', (c) =>
    runBrowserTool(
      c,
      BROWSER_MCP_TOOL_NAMES.consoleLogs,
      c.req.query('tabId') ? { tab_id: c.req.query('tabId') } : {}
    )
  )
}

export function registerAgentRestRoutes(app: Hono, deps: DaemonAgentRestDeps): void {
  if (deps.sessionContextService && deps.requestLocalApproval) {
    deps.sessionContextService.setToolOutputApprovalRequester(deps.requestLocalApproval)
  }
  registerAgentConversationRoutes(app, deps)
  registerAgentCapabilityRoutes(app, deps)
}
