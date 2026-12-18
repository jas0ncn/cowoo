import { describe, expect, it } from 'vitest'
import { TurnMcpCredentials } from './turn-mcp-credentials.js'

const caller = {
  projectId: 'project',
  threadId: 'thread',
  agentId: 'agent',
  sourceMessageId: 'message'
}

describe('per-turn credentials', () => {
  it('resolves active caller grants and browser permissions, then revokes on abort', () => {
    const credentials = new TurnMcpCredentials()
    const controller = new AbortController()
    const token = credentials.issue(caller, false, controller.signal, { permissionMode: 'ask' })
    const browserToken = credentials.issue(caller, true, controller.signal)

    expect(credentials.resolve(token)).toEqual({
      caller,
      browser: false,
      permissionMode: 'ask',
      origin: undefined
    })
    expect(credentials.resolve(browserToken)).toEqual({
      caller,
      browser: true,
      permissionMode: 'auto',
      origin: undefined
    })
    expect(credentials.resolve('invalid')).toBeNull()

    controller.abort()
    expect(credentials.resolve(token)).toBeNull()
    expect(credentials.resolve(browserToken)).toBeNull()
  })
})
