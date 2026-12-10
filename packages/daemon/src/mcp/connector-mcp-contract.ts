import {
  ConnectorBotScopeSchema,
  ConnectorProviderIdSchema,
  type ApprovalOption
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { CowooMcpToolDefinition } from '../prompts/cowoo-mcp-tool-catalog.js'
import { isDirectThread, isProjectManager } from './cowoo-mcp-caller.js'
import type { CowooMcpCallerContext } from './cowoo-mcp-tool-executor.js'

export const CONNECTOR_READONLY_MCP_TOOLS = [
  'list_connectors',
  'get_connector_setup_guide'
] as const

export const CONNECTOR_MUTATING_MCP_TOOLS = [
  'configure_connector_bot',
  'start_connector_pairing',
  'connect_project_channel',
  'connect_thread_channel',
  'manage_channel_binding'
] as const

export const CONNECTOR_MCP_TOOL_NAMES = {
  listConnectors: 'list_connectors',
  getConnectorSetupGuide: 'get_connector_setup_guide',
  configureConnectorBot: 'configure_connector_bot',
  startConnectorPairing: 'start_connector_pairing',
  connectProjectChannel: 'connect_project_channel',
  connectThreadChannel: 'connect_thread_channel',
  manageChannelBinding: 'manage_channel_binding'
} as const

export const CONNECTOR_LOCAL_APPROVAL_OPTIONS: readonly ApprovalOption[] = [
  { id: 'allow_once', label: 'Allow once', kind: 'allow_once' },
  { id: 'deny', label: 'Deny', kind: 'deny' }
]

export const ListConnectorsToolInputSchema = z.object({
  provider: ConnectorProviderIdSchema.optional()
})

export const GetConnectorSetupGuideToolInputSchema = z.object({
  provider: ConnectorProviderIdSchema.default('feishu')
})

export const ConfigureConnectorBotToolInputSchema = z
  .object({
    provider: ConnectorProviderIdSchema.default('feishu'),
    scope: ConnectorBotScopeSchema,
    agent_name: z.string().trim().min(1).max(120).optional(),
    default_project_id: z.string().trim().min(1).optional()
  })
  .strict()

export const StartConnectorPairingToolInputSchema = z.object({
  provider: ConnectorProviderIdSchema.default('feishu')
})

export const ConnectProjectChannelToolInputSchema = z.object({
  provider: ConnectorProviderIdSchema.default('feishu'),
  group_name: z.string().trim().min(1).max(120).optional()
})

export const ConnectThreadChannelToolInputSchema = z.object({
  provider: ConnectorProviderIdSchema.default('feishu'),
  group_name: z.string().trim().min(1).max(120).optional()
})

export const ManageChannelBindingToolInputSchema = z.object({
  provider: ConnectorProviderIdSchema.default('feishu'),
  scope: z.enum(['project', 'thread']).optional(),
  binding_id: z.string().trim().min(1).optional(),
  action: z.enum(['pause', 'resume', 'disconnect'])
})

const CONNECTOR_TOOL_NAME_SET = new Set<string>(Object.values(CONNECTOR_MCP_TOOL_NAMES))

export function isConnectorMcpTool(toolName: string): boolean {
  return CONNECTOR_TOOL_NAME_SET.has(toolName)
}

export const CONNECTOR_MCP_TOOLS: readonly CowooMcpToolDefinition[] = [
  {
    name: CONNECTOR_MCP_TOOL_NAMES.listConnectors,
    description:
      'Inspect configured remote chat connectors (e.g. Feishu), allowlist readiness, connected bots, and channel bindings. Read-only and never returns secrets.',
    inputSchema: z.toJSONSchema(ListConnectorsToolInputSchema, { io: 'input' })
  },
  {
    name: CONNECTOR_MCP_TOOL_NAMES.getConnectorSetupGuide,
    description:
      'Return setup instructions, required/optional permissions, and Batch Import JSON for a connector provider.',
    inputSchema: z.toJSONSchema(GetConnectorSetupGuideToolInputSchema, { io: 'input' })
  },
  {
    name: CONNECTOR_MCP_TOOL_NAMES.configureConnectorBot,
    description:
      'Open a desktop-local QR authorization card (with local-only manual fallback) to connect or re-authorize a global or agent bot. Never pass app_secret.',
    inputSchema: z.toJSONSchema(ConfigureConnectorBotToolInputSchema, { io: 'input' })
  },
  {
    name: CONNECTOR_MCP_TOOL_NAMES.startConnectorPairing,
    description:
      'Start a 5-minute 6-digit pairing session so the user can pair an account via DM to the default bot. Requires local desktop approval.',
    inputSchema: z.toJSONSchema(StartConnectorPairingToolInputSchema, { io: 'input' })
  },
  {
    name: CONNECTOR_MCP_TOOL_NAMES.connectProjectChannel,
    description:
      'Create and bind a remote topic-message group for the current project. Coordinator only; requires local desktop approval.',
    inputSchema: z.toJSONSchema(ConnectProjectChannelToolInputSchema, { io: 'input' })
  },
  {
    name: CONNECTOR_MCP_TOOL_NAMES.connectThreadChannel,
    description:
      'Create and bind a standalone remote group for the current task thread. Rejects if already synced via a project topic-message group. Requires local desktop approval.',
    inputSchema: z.toJSONSchema(ConnectThreadChannelToolInputSchema, { io: 'input' })
  },
  {
    name: CONNECTOR_MCP_TOOL_NAMES.manageChannelBinding,
    description:
      'Pause, resume, or disconnect a project or thread channel binding. Requires local desktop approval.',
    inputSchema: z.toJSONSchema(ManageChannelBindingToolInputSchema, { io: 'input' })
  }
]

export function listConnectorMcpToolsForCaller(
  db: DatabaseSync,
  caller: CowooMcpCallerContext
): CowooMcpToolDefinition[] {
  const manager = isProjectManager(db, caller)
  const isDirect = isDirectThread(db, caller.threadId)
  return CONNECTOR_MCP_TOOLS.filter((tool) => {
    if (tool.name === CONNECTOR_MCP_TOOL_NAMES.connectProjectChannel && !manager) return false
    if (tool.name === CONNECTOR_MCP_TOOL_NAMES.connectThreadChannel && isDirect) return false
    return true
  })
}
