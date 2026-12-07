import { describe, expect, it } from 'vitest'
import { TurnMcpCredentials } from './turn-mcp-credentials.js'

const caller = {
  projectId: 'project',
  threadId: 'thread',
  agentId: 'agent',
  sourceMessageId: 'message'
}
const request = (path: string, data: unknown) =>
  new Request(`http://127.0.0.1${path}`, {
    method: 'POST',
    body: JSON.stringify({ caller: data })
  })

describe('per-turn Pi MCP credentials', () => {
  it('validates the current source message, route and browser grant, then revokes on completion', async () => {
    const credentials = new TurnMcpCredentials()
    const controller = new AbortController()
    const token = credentials.issue(caller, false, controller.signal)
    const path = '/api/mcp/call'
    const browser = '/api/mcp/browser/call'

    await expect(credentials.authorize(token, request(path, caller), path)).resolves.toBe(true)
    for (const key of Object.keys(caller)) {
      await expect(
        credentials.authorize(token, request(path, { ...caller, [key]: 'other' }), path)
      ).resolves.toBe(false)
    }
    await expect(credentials.authorize(token, request(browser, caller), browser)).resolves.toBe(
      false
    )
    await expect(
      credentials.authorize(token, request('/api/projects', caller), '/api/projects')
    ).resolves.toBe(false)

    const browserToken = credentials.issue(caller, true, controller.signal)
    await expect(
      credentials.authorize(browserToken, request(browser, caller), browser)
    ).resolves.toBe(true)
    controller.abort()
    await expect(credentials.authorize(token, request(path, caller), path)).resolves.toBe(false)
    await expect(
      credentials.authorize(browserToken, request(browser, caller), browser)
    ).resolves.toBe(false)
  })
})
