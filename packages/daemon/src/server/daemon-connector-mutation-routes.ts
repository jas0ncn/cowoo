import { ConnectorBotScopeSchema } from '@cowoo/shared'
import type { Context, Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import type { ProjectRepository } from '../db/project-repository.js'
import {
  CONNECTOR_MCP_TOOL_NAMES,
  executeConnectorMcpTool,
  type ConnectorMcpDeps
} from '../mcp/connector-mcp-tools.js'
import type { CowooMcpCallerContext } from '../mcp/cowoo-mcp-tool-executor.js'
import { toolResultToJsonResponse } from './daemon-agent-rest-helpers.js'
import { readJsonBody } from './daemon-route-helpers.js'

export interface ConnectorRouteAgentDeps {
  readonly db: DatabaseSync
  readonly repository?: ProjectRepository
  readonly requestConnectorApproval?: ConnectorMcpDeps['requestConnectorApproval']
}

const StartAuthSessionSchema = z.object({
  scope: ConnectorBotScopeSchema,
  agentId: z.string().min(1).nullable().optional(),
  agentName: z.string().trim().min(1).max(120).optional(),
  defaultProjectId: z.string().min(1).nullable().optional(),
  existingAppId: z.string().min(1).nullable().optional()
})

const ConnectChannelSchema = z.object({
  groupName: z.string().trim().min(1).max(120).optional()
})

const PatchBindingSchema = z.object({
  action: z.enum(['pause', 'resume'])
})

const MultiBotProviderIdSchema = z.enum(['feishu'])

export function parseProviderParam(raw: string | undefined) {
  return MultiBotProviderIdSchema.safeParse(raw)
}

export function registerConnectorMutationRoutes(
  app: Hono,
  connectorManager: ConnectorManager,
  agentDeps?: ConnectorRouteAgentDeps
): void {
  const runAgentConnectorTool = async (
    c: Context,
    caller: CowooMcpCallerContext,
    toolName: string,
    args: unknown
  ) => {
    if (!agentDeps) {
      return c.json({ error: 'Connector agent routing is unavailable.' }, 500)
    }
    const result = await executeConnectorMcpTool(
      {
        db: agentDeps.db,
        connectorManager,
        requestConnectorApproval: agentDeps.requestConnectorApproval
      },
      caller,
      toolName,
      args
    )
    return toolResultToJsonResponse(c, result)
  }

  app.post('/api/connectors/:provider/auth-sessions', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      const data = (body.data ?? {}) as Record<string, unknown>
      return runAgentConnectorTool(
        c,
        principal.grant.caller,
        CONNECTOR_MCP_TOOL_NAMES.configureConnectorBot,
        {
          provider: provider.data,
          ...(data['scope'] !== undefined ? { scope: data['scope'] } : {}),
          ...(typeof data['agentName'] === 'string' ? { agent_name: data['agentName'] } : {}),
          ...(typeof data['defaultProjectId'] === 'string'
            ? { default_project_id: data['defaultProjectId'] }
            : {})
        }
      )
    }
    const parsed = StartAuthSessionSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    let agentId = parsed.data.agentId ?? null
    if (parsed.data.scope === 'agent' && !agentId && parsed.data.agentName) {
      const repository = agentDeps?.repository
      if (!repository) return c.json({ error: 'Agent lookup is unavailable.' }, 400)
      const normalized = parsed.data.agentName.toLowerCase()
      const matches = repository
        .listProjects()
        .flatMap((project) => repository.listProjectAgents(project.id))
        .filter((agent) => agent.name.toLowerCase() === normalized)
      if (matches.length === 0) {
        return c.json({ error: `Agent "${parsed.data.agentName}" was not found.` }, 400)
      }
      if (matches.length > 1) {
        return c.json({ error: `Agent name "${parsed.data.agentName}" is ambiguous.` }, 400)
      }
      agentId = matches[0]!.id
    }
    const session = connectorManager.startQrAuthSession({
      provider: provider.data,
      scope: parsed.data.scope,
      agentId,
      defaultProjectId: parsed.data.defaultProjectId ?? null,
      existingAppId: parsed.data.existingAppId ?? null
    })
    return c.json({ session }, 201)
  })

  app.post('/api/connectors/:provider/pairing', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      return runAgentConnectorTool(
        c,
        principal.grant.caller,
        CONNECTOR_MCP_TOOL_NAMES.startConnectorPairing,
        { provider: provider.data }
      )
    }
    const pairing = connectorManager.startPairingSession(provider.data)
    return c.json({ pairing }, 201)
  })

  app.post('/api/connectors/:provider/projects/:projectId/connect', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ConnectChannelSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      return runAgentConnectorTool(
        c,
        principal.grant.caller,
        CONNECTOR_MCP_TOOL_NAMES.connectProjectChannel,
        {
          provider: provider.data,
          ...(parsed.data.groupName ? { group_name: parsed.data.groupName } : {})
        }
      )
    }
    try {
      const binding = await connectorManager.connectProjectChannel(
        provider.data,
        c.req.param('projectId'),
        parsed.data.groupName
      )
      return c.json({ binding }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/connectors/:provider/threads/:threadId/connect', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ConnectChannelSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      return runAgentConnectorTool(
        c,
        principal.grant.caller,
        CONNECTOR_MCP_TOOL_NAMES.connectThreadChannel,
        {
          provider: provider.data,
          ...(parsed.data.groupName ? { group_name: parsed.data.groupName } : {})
        }
      )
    }
    try {
      const binding = await connectorManager.connectThreadChannel(
        provider.data,
        c.req.param('threadId'),
        parsed.data.groupName
      )
      return c.json({ binding }, 201)
    } catch (error) {
      const status =
        error && typeof error === 'object' && 'statusCode' in error && error.statusCode === 409
          ? 409
          : 400
      return c.json({ error: error instanceof Error ? error.message : String(error) }, status)
    }
  })

  const checkAgentBindingScope = (c: Context, caller: CowooMcpCallerContext) => {
    const existing = connectorManager.connectorRepo.getBindingById(c.req.param('bindingId')!)
    if (!existing) return null
    if (existing.projectId !== caller.projectId) {
      return c.json({ error: 'Binding belongs to another project.' }, 403)
    }
    if (existing.scope === 'thread' && existing.threadId !== caller.threadId) {
      return c.json({ error: 'Binding belongs to another thread.' }, 403)
    }
    return null
  }

  app.patch('/api/connectors/bindings/:bindingId', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = PatchBindingSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      const denied = checkAgentBindingScope(c, principal.grant.caller)
      if (denied) return denied
      return runAgentConnectorTool(
        c,
        principal.grant.caller,
        CONNECTOR_MCP_TOOL_NAMES.manageChannelBinding,
        {
          provider: c.req.query('provider') || 'feishu',
          binding_id: c.req.param('bindingId'),
          action: parsed.data.action
        }
      )
    }
    try {
      const binding = connectorManager.updateBindingStatus(
        c.req.param('bindingId'),
        parsed.data.action
      )
      return c.json({ binding })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/connectors/bindings/:bindingId', async (c) => {
    const principal = c.get('principal')
    if (principal?.kind === 'agent_turn') {
      const denied = checkAgentBindingScope(c, principal.grant.caller)
      if (denied) return denied
      return runAgentConnectorTool(
        c,
        principal.grant.caller,
        CONNECTOR_MCP_TOOL_NAMES.manageChannelBinding,
        {
          provider: c.req.query('provider') || 'feishu',
          binding_id: c.req.param('bindingId'),
          action: 'disconnect'
        }
      )
    }
    const removed = await connectorManager.disconnectBinding(c.req.param('bindingId'))
    return removed ? c.json({ ok: true }) : c.json({ error: 'Binding not found' }, 404)
  })
}
