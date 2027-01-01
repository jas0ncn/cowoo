import {
  ConnectorBotScopeSchema,
  ConnectorRegionSchema,
  InteractionResponseInputSchema,
  NativeGroupAccessDecisionSchema,
  NativeGroupAccessPolicySchema,
  NativeGroupApprovalDecisionSchema
} from '@cowoo/shared'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import type { WeixinConnectorManager } from '../connectors/weixin/weixin-connector-manager.js'
import {
  parseProviderParam,
  registerConnectorMutationRoutes,
  type ConnectorRouteAgentDeps
} from './daemon-connector-mutation-routes.js'
import { readJsonBody } from './daemon-route-helpers.js'

const UpdateProviderSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  autoReplyForwardedMessages: z.boolean().optional(),
  mentionFreeGroupReplies: z.boolean().optional(),
  nativeGroupAccessPolicy: NativeGroupAccessPolicySchema.optional()
})

const ManualCredentialsSchema = z.object({
  appId: z.string().trim().min(1),
  appSecret: z.string().trim().min(1),
  domain: ConnectorRegionSchema.optional()
})

const DirectManualBotSchema = ManualCredentialsSchema.extend({
  scope: ConnectorBotScopeSchema,
  agentId: z.string().min(1).nullable().optional(),
  defaultProjectId: z.string().min(1).nullable().optional()
})

const UpdateBotSchema = z.object({
  enabled: z.boolean().optional(),
  defaultProjectId: z.string().min(1).nullable().optional()
})

const AddAllowlistSchema = z.object({
  id: z.string().trim().min(1),
  idType: z.enum(['union_id', 'open_id']),
  displayName: z.string().trim().max(120).optional()
})

export function registerConnectorRoutes(
  app: Hono,
  connectorManager: ConnectorManager,
  weixinManager?: WeixinConnectorManager,
  agentDeps?: ConnectorRouteAgentDeps
): void {
  registerConnectorMutationRoutes(app, connectorManager, agentDeps)

  app.get('/api/connectors', (c) => {
    const isMaster = c.get('principal')?.kind === 'master'
    return c.json({
      providers: connectorManager.listProviders(true),
      ...(weixinManager && isMaster ? { weixin: weixinManager.getOverview() } : {})
    })
  })

  app.patch('/api/connectors/:provider/settings', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateProviderSettingsSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    return c.json({
      overview: connectorManager.updateProviderSettings(provider.data, parsed.data)
    })
  })

  app.post('/api/connectors/:provider/native-groups/requests/:requestId/decide', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = z.object({ decision: NativeGroupAccessDecisionSchema }).safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const decided = await connectorManager.inboundRouter.decideNativeAccess(
      provider.data,
      c.req.param('requestId'),
      parsed.data.decision
    )
    if (!decided) return c.json({ error: 'Access request unavailable' }, 404)
    return c.json({ overview: connectorManager.connectorRepo.getProviderOverview(provider.data) })
  })

  app.delete('/api/connectors/:provider/native-groups/grants/:grantId', (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    if (
      !connectorManager.connectorRepo.nativeAccess.revoke(
        provider.data,
        c.req.param('grantId'),
        Date.now()
      )
    ) {
      return c.json({ error: 'Group grant unavailable' }, 404)
    }
    return c.json({ overview: connectorManager.broadcastOverview(provider.data) })
  })

  app.post(
    '/api/connectors/:provider/native-groups/tool-approvals/:requestId/respond',
    async (c) => {
      const provider = parseProviderParam(c.req.param('provider'))
      if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      const parsed = z
        .union([
          z.object({ decision: NativeGroupApprovalDecisionSchema }),
          InteractionResponseInputSchema.options[1]
        ])
        .safeParse(body.data)
      if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
      const response =
        'decision' in parsed.data ? { kind: 'approval' as const, ...parsed.data } : parsed.data
      const resolved = await connectorManager.inboundRouter.nativeApprovals.respond(
        provider.data,
        c.req.param('requestId'),
        response
      )
      if (!resolved) return c.json({ error: 'Tool approval unavailable' }, 404)
      return c.json({ overview: connectorManager.connectorRepo.getProviderOverview(provider.data) })
    }
  )

  app.post('/api/connectors/:provider/auth-sessions/:sessionId/refresh', (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    try {
      const session = connectorManager.refreshQrAuthSession(c.req.param('sessionId'))
      return c.json({ session })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/connectors/:provider/auth-sessions/:sessionId', (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const cancelled = connectorManager.cancelAuthSession(c.req.param('sessionId'))
    return cancelled ? c.json({ ok: true }) : c.json({ error: 'Auth session not found' }, 404)
  })

  app.post('/api/connectors/:provider/auth-sessions/:sessionId/manual', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ManualCredentialsSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const bot = await connectorManager.completeAuthSessionManually(
        c.req.param('sessionId'),
        parsed.data
      )
      return c.json({ bot })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/connectors/:provider/bots/manual', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = DirectManualBotSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const bot = await connectorManager.connectBotManually({
        provider: provider.data,
        ...parsed.data
      })
      return c.json({ bot }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/connectors/:provider/bots/:botId/recheck', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    try {
      const bot = await connectorManager.recheckBot(provider.data, c.req.param('botId'))
      return c.json({ bot })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.patch('/api/connectors/:provider/bots/:botId', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateBotSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const bot = await connectorManager.updateBot(provider.data, c.req.param('botId'), parsed.data)
      return c.json({ bot })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/connectors/:provider/bots/:botId', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const deleted = await connectorManager.deleteBot(provider.data, c.req.param('botId'))
    return deleted ? c.json({ ok: true }) : c.json({ error: 'Connector bot not found' }, 404)
  })

  app.post('/api/connectors/:provider/allowlist', async (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = AddAllowlistSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    return c.json({ overview: connectorManager.addAllowlistEntry(provider.data, parsed.data) }, 201)
  })

  app.delete('/api/connectors/:provider/allowlist/:entryId', (c) => {
    const provider = parseProviderParam(c.req.param('provider'))
    if (!provider.success) return c.json({ error: 'Unsupported provider' }, 404)
    return c.json({
      overview: connectorManager.removeAllowlistEntry(provider.data, c.req.param('entryId'))
    })
  })
}
