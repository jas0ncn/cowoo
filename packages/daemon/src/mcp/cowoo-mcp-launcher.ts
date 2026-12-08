import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineMcpStdioSpec } from '@cowoo/agent-engine'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import { BROWSER_MCP_SERVER_NAME, BROWSER_MCP_TOOL_NAMES } from './browser-mcp-tools.js'

export interface CowooMcpEndpoint {
  readonly url: string
  readonly bearerToken: string
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
  readonly sourceMessageId: string
  readonly browserMcpEnabled?: boolean
}

export function resolveCowooMcpShimPath(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url))
  return resolve(currentDir, 'cowoo-mcp-stdio-shim.js')
}

export const ALWAYS_AUTO_APPROVE_COWOO_TOOLS = [
  COWOO_MCP_TOOL_NAMES.listThreadAttachments,
  COWOO_MCP_TOOL_NAMES.readThreadAttachment,
  COWOO_MCP_TOOL_NAMES.searchThreadAttachment
] as const

function buildStdioSpec(
  endpoint: CowooMcpEndpoint,
  name: 'cowoo' | typeof BROWSER_MCP_SERVER_NAME
): EngineMcpStdioSpec {
  return {
    name,
    autoApproveTools: Object.values(
      name === BROWSER_MCP_SERVER_NAME ? BROWSER_MCP_TOOL_NAMES : COWOO_MCP_TOOL_NAMES
    ),
    ...(name === 'cowoo' ? { alwaysAutoApproveTools: [...ALWAYS_AUTO_APPROVE_COWOO_TOOLS] } : {}),
    command: process.execPath,
    args: [resolveCowooMcpShimPath()],
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      COWOO_MCP_SERVER: name,
      COWOO_DAEMON_URL: endpoint.url,
      COWOO_DAEMON_TOKEN: endpoint.bearerToken,
      COWOO_PROJECT_ID: endpoint.projectId,
      COWOO_THREAD_ID: endpoint.threadId,
      COWOO_AGENT_ID: endpoint.agentId,
      COWOO_MESSAGE_ID: endpoint.sourceMessageId
    }
  }
}

export function buildCowooMcpStdioSpec(endpoint: CowooMcpEndpoint): EngineMcpStdioSpec {
  return buildStdioSpec(endpoint, 'cowoo')
}

export function buildCowooMcpStdioSpecs(endpoint: CowooMcpEndpoint): EngineMcpStdioSpec[] {
  const specs: EngineMcpStdioSpec[] = [buildStdioSpec(endpoint, 'cowoo')]
  if (endpoint.browserMcpEnabled) {
    specs.push(buildStdioSpec(endpoint, BROWSER_MCP_SERVER_NAME))
  }
  return specs
}
