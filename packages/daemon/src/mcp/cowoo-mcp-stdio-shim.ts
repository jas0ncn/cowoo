import { randomUUID } from 'node:crypto'
import { diagnosticErrorCode, writeDiagnosticLog } from '@cowoo/shared'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { COWOO_BRIDGE_MCP_TOOLS, handleBridgeToolCall } from './cowoo-mcp-bridge-tools.js'

function requireEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing required Cowoo MCP environment variable: ${name}`)
  }

  return value
}

async function main(): Promise<void> {
  const baseUrl = requireEnv('COWOO_DAEMON_URL')
  const token = requireEnv('COWOO_DAEMON_TOKEN')
  const threadId = requireEnv('COWOO_THREAD_ID')
  const serverName = process.env['COWOO_MCP_SERVER']?.trim() || 'cowoo'

  const server = new Server({ name: serverName, version: '0.0.1' }, { capabilities: { tools: {} } })

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: [...COWOO_BRIDGE_MCP_TOOLS] }
  })

  const invocationNamespace = randomUUID()
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const result = await handleBridgeToolCall({
      baseUrl,
      token,
      threadId,
      name: request.params.name,
      args: request.params.arguments ?? {},
      idempotencyKey: `${invocationNamespace}:${extra.requestId}`
    })

    return {
      isError: result.isError,
      content: result.content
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
