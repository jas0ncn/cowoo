import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineMcpStdioSpec } from '@cowoo/agent-engine'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import { BROWSER_MCP_SERVER_NAME, BROWSER_MCP_TOOL_NAMES } from './browser-mcp-tools.js'
import {
  CONNECTOR_MUTATING_MCP_TOOLS,
  CONNECTOR_READONLY_MCP_TOOLS
} from './connector-mcp-tools.js'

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
  'read_channel_history',
  'read_channel_message',
  'search_channel_history',
  COWOO_MCP_TOOL_NAMES.listThreadAttachments,
  COWOO_MCP_TOOL_NAMES.readThreadAttachment,
  COWOO_MCP_TOOL_NAMES.searchThreadAttachment,
  ...CONNECTOR_READONLY_MCP_TOOLS
] as const

const MUTATING_CONNECTOR_TOOL_SET = new Set<string>(CONNECTOR_MUTATING_MCP_TOOLS)

function buildStdioSpec(
  endpoint: CowooMcpEndpoint,
  name: 'cowoo' | typeof BROWSER_MCP_SERVER_NAME
): EngineMcpStdioSpec {
  const autoApproveTools =
    name === BROWSER_MCP_SERVER_NAME
      ? Object.values(BROWSER_MCP_TOOL_NAMES)
      : [...Object.values(COWOO_MCP_TOOL_NAMES), ...CONNECTOR_READONLY_MCP_TOOLS].filter(
          (toolName) => !MUTATING_CONNECTOR_TOOL_SET.has(toolName)
        )
  return {
    name,
    autoApproveTools,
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
