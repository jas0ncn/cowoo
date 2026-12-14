import type { Hono } from 'hono'
import { z } from 'zod'
import { createChiefMcpHandlers, type ChiefMcpRoutesDeps } from './daemon-chief-mcp.js'
import { requireAgentTurnCaller } from './daemon-agent-rest-helpers.js'
import { readJsonBody } from './daemon-route-helpers.js'

const action = z.strictObject({ name: z.string().min(1), arguments: z.unknown().optional() })

export function registerChiefActionRoutes(app: Hono, deps: ChiefMcpRoutesDeps) {
  const chief = createChiefMcpHandlers(deps)
  app.post('/api/chief/actions/list', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    if (!z.strictObject({}).safeParse(body.data).success)
      return c.json({ error: 'Unexpected arguments.' }, 400)
    return c.json({
      tools: chief.listScopedTools(auth.caller) ?? chief.addReporterTool(auth.caller, [])
    })
  })
  app.post('/api/chief/actions/call', async (c) => {
    const auth = requireAgentTurnCaller(c)
    if (!auth.ok) return auth.response
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = action.safeParse(body.data)
    if (!parsed.success) return c.json({ error: 'Invalid Chief action.' }, 400)
    const { name, arguments: args } = parsed.data
    const tools = chief.listScopedTools(auth.caller) ?? chief.addReporterTool(auth.caller, [])
    if (!tools.some((tool) => tool.name === name))
      return c.json({
        isError: true,
        content: [{ type: 'text', text: 'Action unavailable for this turn.' }]
      })
    const result = await chief.call(auth.caller, name, args ?? {})
    if (!result) return c.json({ error: 'Unknown Chief action.' }, 400)
    return c.json(result)
  })
}
