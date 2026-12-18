import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EngineMcpStdioSpec } from '@cowoo/agent-engine'
import { COWOO_BRIDGE_TOOL_NAMES } from './cowoo-mcp-bridge-tools.js'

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
  COWOO_BRIDGE_TOOL_NAMES.sendMessage,
  COWOO_BRIDGE_TOOL_NAMES.cowoo
] as const

/**
 * Builds the constant O(1) MCP stdio spec (`send_message` + `cowoo` CLI bridge).
 * Authorization and `ask`-mode approvals are enforced server-side by the daemon REST policy layer.
 */
export function buildCowooMcpStdioSpec(endpoint: CowooMcpEndpoint): EngineMcpStdioSpec {
  const tools = [...ALWAYS_AUTO_APPROVE_COWOO_TOOLS]

  return {
    name: 'cowoo',
    autoApproveTools: tools,
    alwaysAutoApproveTools: tools,
    command: process.execPath,
    args: [resolveCowooMcpShimPath()],
    env: {
      ELECTRON_RUN_AS_NODE: '1',
      COWOO_MCP_SERVER: 'cowoo',
      COWOO_DAEMON_URL: endpoint.url,
      COWOO_DAEMON_TOKEN: endpoint.bearerToken,
      COWOO_PROJECT_ID: endpoint.projectId,
      COWOO_THREAD_ID: endpoint.threadId,
      COWOO_AGENT_ID: endpoint.agentId,
      COWOO_MESSAGE_ID: endpoint.sourceMessageId
    }
  }
}

export function buildCowooMcpStdioSpecs(endpoint: CowooMcpEndpoint): EngineMcpStdioSpec[] {
  return [buildCowooMcpStdioSpec(endpoint)]
}
