import { WOO_OPERATIONS } from '@cowoo/shared'
import type { Hono } from 'hono'
import { z } from 'zod'
import { createWooMcpHandlers, type WooMcpRoutesDeps } from './daemon-woo-mcp.js'
import { requireAgentTurnCaller, toolResultToJsonResponse } from './daemon-agent-rest-helpers.js'
import { readJsonBody } from './daemon-route-helpers.js'

const discovery = z.strictObject({
  name: z.string().min(1).max(200).optional(),
  brief: z.boolean().optional()
})
export function registerWooActionRoutes(app: Hono, deps: WooMcpRoutesDeps) {
  const woo = createWooMcpHandlers(deps)
  app.post('/api/woo/actions/list', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = discovery.safeParse(body.data)
    if (!parsed.success) return c.json({ error: 'Unexpected arguments.' }, 400)
    const { name: requested, brief } = parsed.data
    const available = woo.available(auth.caller)
    const tools = available.flatMap((tool) => {
      const op = WOO_OPERATIONS.find((entry) => entry.name === tool.name)
      if (!op || (requested && requested !== op.name && requested !== op.command)) return []
      return [
        {
          name: tool.name,
          command: 'cowoo ' + op.command,
          description: tool.description,
          ...(!brief && { inputSchema: tool.inputSchema })
        }
      ]
    })
    return c.json({ tools })
  })
  for (const op of WOO_OPERATIONS) {
    app.on(op.method, op.path, async (c) => {
      const auth = requireAgentTurnCaller(c)
      if (!auth.ok) return auth.response
      let input: unknown = {}
      if (op.method === 'POST') {
        const body = await readJsonBody(c)
        if (!body.ok) return body.response
        input = body.data
        if (!input || typeof input !== 'object' || Array.isArray(input) || 'caller' in input)
          return c.json({ error: 'Invalid Woo arguments.' }, 400)
      }
      const result = await woo.call(auth.caller, op.name, input)
      if (!result) return c.json({ error: 'Action unavailable for this turn.' }, 403)
      return toolResultToJsonResponse(c, result)
    })
  }
}
