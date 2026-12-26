import type { Agent, ApprovalOption } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import { rowToAgent, type AgentRow } from '../db/row-mappers.js'
import {
  ConfigureConnectorBotToolInputSchema,
  CONNECTOR_LOCAL_APPROVAL_OPTIONS,
  CONNECTOR_MCP_TOOL_NAMES,
  ConnectProjectChannelToolInputSchema,
  ConnectThreadChannelToolInputSchema,
  GetConnectorSetupGuideToolInputSchema,
  ListConnectorsToolInputSchema,
  ManageChannelBindingToolInputSchema,
  StartConnectorPairingToolInputSchema
} from './connector-mcp-contract.js'
import { isDirectThread, isProjectManager } from './cowoo-mcp-caller.js'
import type { CowooMcpCallerContext, CowooMcpToolResult } from './cowoo-mcp-tool-executor.js'

export {
  CONNECTOR_LOCAL_APPROVAL_OPTIONS,
  CONNECTOR_MCP_TOOL_NAMES,
  CONNECTOR_MCP_TOOLS,
  CONNECTOR_MUTATING_MCP_TOOLS,
  CONNECTOR_READONLY_MCP_TOOLS,
  ConfigureConnectorBotToolInputSchema,
  isConnectorMcpTool,
  listConnectorMcpToolsForCaller
} from './connector-mcp-contract.js'

export interface ConnectorMcpDeps {
  readonly db: DatabaseSync
  readonly connectorManager?: ConnectorManager
  readonly requestConnectorApproval?: (input: {
    readonly caller: CowooMcpCallerContext
    readonly title: string
    readonly action: string
    readonly detail?: string
    readonly options: ApprovalOption[]
  }) => Promise<'allow_once' | 'allow_always' | 'deny'>
}

const REMOTE_BLOCK_ERROR =
  'This connector security action cannot be initiated from a remote chat turn. Please complete it directly on Cowoo Desktop.'

function textResult(text: string, isError = false): CowooMcpToolResult {
  return { isError, content: [{ type: 'text', text }] }
}

export function isCallerTurnRemoteOrigin(db: DatabaseSync, caller: CowooMcpCallerContext): boolean {
  const row = db
    .prepare(
      `SELECT origin_json FROM messages
       WHERE thread_id = ? AND sender_type = 'user'
         AND created_at <= COALESCE((SELECT created_at FROM messages WHERE id = ?), 9223372036854775807)
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .get(caller.threadId, caller.sourceMessageId) as { origin_json: string | null } | undefined
  return row?.origin_json != null
}

function isActiveHumanTriggeredTurn(db: DatabaseSync, caller: CowooMcpCallerContext): boolean {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM messages m JOIN threads t ON t.id = m.thread_id
         WHERE t.project_id = ? AND t.id = ? AND m.id = ?
           AND m.sender_type = 'agent' AND m.sender_agent_id = ? AND m.status = 'streaming'
           AND EXISTS (
             SELECT 1 FROM messages u WHERE u.thread_id = m.thread_id
               AND u.sender_type = 'user' AND u.created_at <= m.created_at
           )`
      )
      .get(caller.projectId, caller.threadId, caller.sourceMessageId, caller.agentId)
  )
}

function findProjectAgentByName(
  db: DatabaseSync,
  projectId: string,
  rawName: string
): Agent | null {
  const normalized = rawName.trim().replace(/^@+/, '').toLowerCase()
  const rows = db
    .prepare(
      `SELECT * FROM agents
       WHERE archived_at IS NULL
         AND (project_id = ? OR id IN (SELECT agent_id FROM project_global_agents WHERE project_id = ?))`
    )
    .all(projectId, projectId) as unknown as AgentRow[]
  const match = rows.find((row) => row.name.toLowerCase() === normalized)
  return match ? rowToAgent(match) : null
}

function loadAgent(db: DatabaseSync, agentId: string): Agent | null {
  const row = db
    .prepare('SELECT * FROM agents WHERE id = ? AND archived_at IS NULL')
    .get(agentId) as AgentRow | undefined
  return row ? rowToAgent(row) : null
}

async function requireLocalApproval(
  deps: ConnectorMcpDeps,
  caller: CowooMcpCallerContext,
  title: string,
  action: string,
  detail?: string
): Promise<boolean> {
  if (!deps.requestConnectorApproval) return false
  const decision = await deps.requestConnectorApproval({
    caller,
    title,
    action,
    detail,
    options: [...CONNECTOR_LOCAL_APPROVAL_OPTIONS]
  })
  return decision === 'allow_once'
}

export async function executeConnectorMcpTool(
  deps: ConnectorMcpDeps,
  caller: CowooMcpCallerContext,
  toolName: string,
  rawArgs: unknown
): Promise<CowooMcpToolResult> {
  if (!deps.connectorManager) {
    return textResult('Connectors service is unavailable.', true)
  }
  const manager = deps.connectorManager

  switch (toolName) {
    case CONNECTOR_MCP_TOOL_NAMES.listConnectors: {
      const parsed = ListConnectorsToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const all = manager.listProviders()
      const providers = parsed.data.provider
        ? all.filter((item) => item.provider === parsed.data.provider)
        : all
      return textResult(JSON.stringify({ providers }))
    }

    case CONNECTOR_MCP_TOOL_NAMES.getConnectorSetupGuide: {
      const parsed = GetConnectorSetupGuideToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      const overview = manager.listProviders().find((p) => p.provider === parsed.data.provider)
      const missing = overview?.defaultBot?.missingRequiredScopes ?? []
      return textResult(JSON.stringify(manager.getSetupGuide(parsed.data.provider, missing)))
    }

    case CONNECTOR_MCP_TOOL_NAMES.configureConnectorBot: {
      const parsed = ConfigureConnectorBotToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) {
        return textResult(
          `Invalid arguments (plaintext credentials are forbidden): ${parsed.error.message}`,
          true
        )
      }
      if (!isActiveHumanTriggeredTurn(deps.db, caller)) {
        return textResult(
          'Connector bot configuration requires an active human-triggered turn.',
          true
        )
      }
      if (isCallerTurnRemoteOrigin(deps.db, caller)) {
        return textResult(REMOTE_BLOCK_ERROR, true)
      }

      const coordinator = isProjectManager(deps.db, caller)
      const callerAgent = loadAgent(deps.db, caller.agentId)
      if (!callerAgent) return textResult('Unknown caller agent.', true)

      let targetAgent: Agent | null = null
      if (parsed.data.scope === 'global') {
        if (!coordinator) {
          return textResult(
            'Only the project coordinator can configure the global default connector bot.',
            true
          )
        }
      } else if (parsed.data.agent_name) {
        targetAgent = findProjectAgentByName(deps.db, caller.projectId, parsed.data.agent_name)
        if (!targetAgent) {
          return textResult(
            `Agent "${parsed.data.agent_name}" was not found in this project.`,
            true
          )
        }
        if (!coordinator && targetAgent.id !== callerAgent.id) {
          return textResult('You may only configure a dedicated bot for yourself.', true)
        }
      } else {
        targetAgent = callerAgent
      }

      const existingBot =
        parsed.data.scope === 'global'
          ? manager.connectorRepo.getGlobalBot(parsed.data.provider)
          : targetAgent
            ? manager.connectorRepo.getAgentBot(parsed.data.provider, targetAgent.id)
            : null

      const result = await manager.startMcpBotAuth({
        threadId: caller.threadId,
        messageId: caller.sourceMessageId,
        callerAgentId: caller.agentId,
        provider: parsed.data.provider,
        scope: parsed.data.scope,
        targetAgentId: targetAgent?.id ?? null,
        targetAgentName: targetAgent?.name ?? null,
        defaultProjectId:
          parsed.data.default_project_id ??
          (targetAgent?.scope === 'global' ? caller.projectId : null),
        existingAppId: existingBot?.externalAppId ?? null
      })

      if (!result.ok || !result.bot) {
        return textResult(
          JSON.stringify({
            ok: false,
            cancelled: Boolean(result.cancelled),
            error: result.error ?? 'Authorization was cancelled.'
          }),
          !result.cancelled
        )
      }
      return textResult(
        JSON.stringify({
          ok: true,
          provider: result.bot.provider,
          scope: result.bot.scope,
          appId: result.bot.externalAppId,
          botName: result.bot.botName,
          status: result.bot.status,
          missingRequiredScopes: result.bot.missingRequiredScopes
        })
      )
    }

    case CONNECTOR_MCP_TOOL_NAMES.startConnectorPairing: {
      const parsed = StartConnectorPairingToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      if (!isActiveHumanTriggeredTurn(deps.db, caller)) {
        return textResult(
          'Starting connector pairing requires an active human-triggered turn.',
          true
        )
      }
      if (isCallerTurnRemoteOrigin(deps.db, caller)) return textResult(REMOTE_BLOCK_ERROR, true)
      const approved = await requireLocalApproval(
        deps,
        caller,
        `Generate a 6-digit ${parsed.data.provider} pairing code?`,
        toolName
      )
      if (!approved) return textResult('Pairing request was denied by user.', true)
      return textResult(
        JSON.stringify({ ok: true, pairing: manager.startPairingSession(parsed.data.provider) })
      )
    }

    case CONNECTOR_MCP_TOOL_NAMES.connectProjectChannel: {
      const parsed = ConnectProjectChannelToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      if (!isProjectManager(deps.db, caller)) {
        return textResult(
          'Only the current project coordinator may connect a project channel.',
          true
        )
      }
      if (!isActiveHumanTriggeredTurn(deps.db, caller)) {
        return textResult(
          'Connecting a project channel requires an active human-triggered turn.',
          true
        )
      }
      const title = parsed.data.group_name
        ? `Create ${parsed.data.provider} group "${parsed.data.group_name}" and sync with this project?`
        : `Create a ${parsed.data.provider} topic-message group and sync with this project?`
      if (!(await requireLocalApproval(deps, caller, title, toolName))) {
        return textResult('Project channel connection was denied by user.', true)
      }
      const binding = await manager.connectProjectChannel(
        parsed.data.provider,
        caller.projectId,
        parsed.data.group_name
      )
      return textResult(JSON.stringify({ ok: true, binding }))
    }

    case CONNECTOR_MCP_TOOL_NAMES.connectThreadChannel: {
      const parsed = ConnectThreadChannelToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      if (isDirectThread(deps.db, caller.threadId)) {
        return textResult('Standalone channel sync is only available for task threads.', true)
      }
      if (!isActiveHumanTriggeredTurn(deps.db, caller)) {
        return textResult(
          'Connecting a thread channel requires an active human-triggered turn.',
          true
        )
      }
      const title = parsed.data.group_name
        ? `Create ${parsed.data.provider} group "${parsed.data.group_name}" and sync with this thread?`
        : `Create a ${parsed.data.provider} group and sync with this thread?`
      if (!(await requireLocalApproval(deps, caller, title, toolName))) {
        return textResult('Thread channel connection was denied by user.', true)
      }
      const binding = await manager.connectThreadChannel(
        parsed.data.provider,
        caller.threadId,
        parsed.data.group_name
      )
      return textResult(JSON.stringify({ ok: true, binding }))
    }

    case CONNECTOR_MCP_TOOL_NAMES.manageChannelBinding: {
      const parsed = ManageChannelBindingToolInputSchema.safeParse(rawArgs)
      if (!parsed.success) return textResult(`Invalid arguments: ${parsed.error.message}`, true)
      if (!isActiveHumanTriggeredTurn(deps.db, caller)) {
        return textResult(
          'Managing channel bindings requires an active human-triggered turn.',
          true
        )
      }
      if (parsed.data.action === 'disconnect' && isCallerTurnRemoteOrigin(deps.db, caller)) {
        return textResult(REMOTE_BLOCK_ERROR, true)
      }
      const binding =
        (parsed.data.binding_id
          ? manager.connectorRepo.getBindingById(parsed.data.binding_id)
          : null) ??
        (parsed.data.scope === 'project'
          ? manager.connectorRepo.getProjectBinding(parsed.data.provider, caller.projectId)
          : parsed.data.scope === 'thread'
            ? manager.connectorRepo.getThreadBinding(parsed.data.provider, caller.threadId)
            : (manager.connectorRepo.getThreadBinding(parsed.data.provider, caller.threadId) ??
              manager.connectorRepo.getProjectBinding(parsed.data.provider, caller.projectId)))

      if (
        !binding ||
        binding.projectId !== caller.projectId ||
        (binding.scope === 'thread' && binding.threadId !== caller.threadId)
      ) {
        return textResult('No matching channel binding found for this project or thread.', true)
      }
      const label = `${parsed.data.action[0]!.toUpperCase()}${parsed.data.action.slice(1)}`
      if (
        !(await requireLocalApproval(
          deps,
          caller,
          `${label} channel sync for "${binding.groupName}"?`,
          toolName
        ))
      ) {
        return textResult('Channel binding change was denied by user.', true)
      }
      if (parsed.data.action === 'disconnect') {
        await manager.disconnectBinding(binding.id)
        return textResult(JSON.stringify({ ok: true, disconnected: true, bindingId: binding.id }))
      }
      return textResult(
        JSON.stringify({
          ok: true,
          binding: manager.updateBindingStatus(binding.id, parsed.data.action)
        })
      )
    }

    default:
      return textResult(`Unknown connector MCP tool: ${toolName}`, true)
  }
}
