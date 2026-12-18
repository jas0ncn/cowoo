import { Hono } from 'hono'
import { expect, it } from 'vitest'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { configureDaemonMiddleware, readJsonBody } from './daemon-route-helpers.js'

it('limits MCP bodies after token checks and passes only caller-verified data to the route', async () => {
  const app = new Hono()
  const credentials = new TurnMcpCredentials()
  const caller = { projectId: 'p', threadId: 't', agentId: 'a', sourceMessageId: 's' }
  const token = credentials.issue(caller, false, new AbortController().signal)
  configureDaemonMiddleware(app, 'daemon', credentials)
  app.post('/api/mcp/call', async (c) => {
    const body = await readJsonBody(c)
    return body.ok ? c.json(body.data) : body.response
  })
  const request = (key: string, body: string, headers = {}) =>
    app.request('/api/mcp/call', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, ...headers },
      body
    })
  const payload = { caller, name: 'read_memory' }
  expect(await (await request(token, JSON.stringify(payload))).json()).toEqual(payload)
  expect(
    (await request(token, JSON.stringify({ caller: { ...caller, threadId: 'other' } }))).status
  ).toBe(401)
  expect((await request(token, 'null')).status).toBe(401)
  const headers = { 'content-length': '8388609' }
  expect((await request('invalid', '{}', headers)).status).toBe(401)
  expect((await request(token, '{}', headers)).status).toBe(413)
  expect((await request('daemon', 'x'.repeat(8388609))).status).toBe(413)
})
