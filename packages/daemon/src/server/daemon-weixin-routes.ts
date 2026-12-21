import type { Hono } from 'hono'
import { z } from 'zod'
import type { WeixinConnectorManager } from '../connectors/weixin/weixin-connector-manager.js'
import { readJsonBody } from './daemon-route-helpers.js'

const VerifyCodeSchema = z.object({
  verifyCode: z.string().trim().min(1).max(32)
})

const UpdateWeixinSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  defaultProjectId: z.string().min(1).nullable().optional(),
  defaultAgentId: z.string().min(1).nullable().optional()
})

/**
 * Registers WeChat connector management routes (Desktop-only; intentionally NOT in AGENT_ROUTE_POLICIES
 * so agent_turn principals receive 403 Forbidden by default).
 */
export function registerWeixinConnectorRoutes(
  app: Hono,
  weixinManager: WeixinConnectorManager
): void {
  app.get('/api/connectors/weixin', (c) => {
    return c.json({
      overview: weixinManager.getOverview(),
      qrSession: weixinManager.getQrSession()
    })
  })

  app.post('/api/connectors/weixin/qr-sessions', async (c) => {
    try {
      const session = await weixinManager.startQrSession()
      return c.json({ session }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/connectors/weixin/qr-sessions/:sessionId/verify-code', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = VerifyCodeSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const session = weixinManager.submitQrVerifyCode(
        c.req.param('sessionId'),
        parsed.data.verifyCode
      )
      return c.json({ session })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.post('/api/connectors/weixin/qr-sessions/:sessionId/refresh', (c) => {
    try {
      const session = weixinManager.refreshQrSession(c.req.param('sessionId'))
      return c.json({ session })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/connectors/weixin/qr-sessions/:sessionId', (c) => {
    const cancelled = weixinManager.cancelQrSession(c.req.param('sessionId'))
    return cancelled ? c.json({ ok: true }) : c.json({ error: 'QR session not found' }, 404)
  })

  app.patch('/api/connectors/weixin/settings', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateWeixinSettingsSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    try {
      const overview = await weixinManager.updateSettings(parsed.data)
      return c.json({ overview })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/connectors/weixin/account', async (c) => {
    const overview = await weixinManager.disconnect()
    return c.json({ overview })
  })
}
