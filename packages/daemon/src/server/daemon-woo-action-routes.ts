import type { Hono } from 'hono'
import { z } from 'zod'
import { createWooMcpHandlers, type WooMcpRoutesDeps } from './daemon-woo-mcp.js'
import { requireAgentTurnCaller } from './daemon-agent-rest-helpers.js'
import { readJsonBody } from './daemon-route-helpers.js'

const discovery = z.strictObject({
  name: z.string().min(1).max(200).optional(),
  brief: z.boolean().optional()
})
const action = z.strictObject({ name: z.string().min(1), arguments: z.unknown().optional() })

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
    const available = woo.listScopedTools(auth.caller) ?? woo.addReporterTool(auth.caller, [])
    const tools = requested ? available.filter((tool) => tool.name === requested) : available
    return c.json({
      tools: brief ? tools.map(({ name, description }) => ({ name, description })) : tools
    })
  })
  app.post('/api/woo/actions/call', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = action.safeParse(body.data)
    if (!parsed.success) return c.json({ error: 'Invalid Woo action.' }, 400)
    const { name, arguments: args } = parsed.data
    const tools = woo.listScopedTools(auth.caller) ?? woo.addReporterTool(auth.caller, [])
    if (!tools.some((tool) => tool.name === name))
      return c.json({
        isError: true,
        content: [{ type: 'text', text: 'Action unavailable for this turn.' }]
      })
    const result = await woo.call(auth.caller, name, args ?? {})
    if (!result) return c.json({ error: 'Unknown Woo action.' }, 400)
    return c.json(result)
  })
}
