import { randomUUID } from 'node:crypto'
import { diagnosticErrorCode, writeDiagnosticLog } from '@cowoo/shared'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing required Cowoo MCP environment variable: ${name}`)
  }
  return value
}

async function daemonPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const baseUrl = requireEnv('COWOO_DAEMON_URL')
  const token = requireEnv('COWOO_DAEMON_TOKEN')
  const request = () =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    })
  const response = await request().catch((error: unknown) => {
    if (
      path === '/api/mcp/call' &&
      (body.name === COWOO_MCP_TOOL_NAMES.sendMessage ||
        body.name === COWOO_MCP_TOOL_NAMES.createThread)
    )
      return request()
    throw error
  })
  if (!response.ok) {
    const errText = await response.text()
    throw new Error(`Cowoo daemon MCP RPC failed (${response.status}): ${errText}`)
  }
  return (await response.json()) as T
}

async function main(): Promise<void> {
  const caller = {
    projectId: requireEnv('COWOO_PROJECT_ID'),
    threadId: requireEnv('COWOO_THREAD_ID'),
    agentId: requireEnv('COWOO_AGENT_ID'),
    sourceMessageId: requireEnv('COWOO_MESSAGE_ID')
  }

  const serverName = process.env['COWOO_MCP_SERVER']?.trim() || 'cowoo'
  const rpcPrefix = serverName === 'cowoo_browser' ? '/api/mcp/browser' : '/api/mcp'

  const server = new Server({ name: serverName, version: '0.0.1' }, { capabilities: { tools: {} } })

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const res = await daemonPost<{ tools: unknown[] }>(`${rpcPrefix}/tools`, { caller })
    return { tools: res.tools }
  })

  const invocationNamespace = randomUUID()
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const res = await daemonPost<{
      isError?: boolean
      content: Array<
        { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
      >
    }>(`${rpcPrefix}/call`, {
      caller,
      name: request.params.name,
      invocationId: `${invocationNamespace}:${extra.requestId}`,
      arguments: request.params.arguments ?? {}
    })
    return {
      isError: res.isError,
      content: res.content
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

void main().catch((error) => {
  writeDiagnosticLog(console.error, 'mcp-shim', 'startup_failed', {
    code: diagnosticErrorCode(error)
  })
  process.exit(1)
})
