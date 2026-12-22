import { describe, expect, it } from 'vitest'
import {
  COWOO_BRIDGE_MCP_TOOLS,
  COWOO_BRIDGE_TOOL_NAMES,
  handleBridgeToolCall
} from './cowoo-mcp-bridge-tools.js'

describe('O(1) Cowoo MCP bridge tools', () => {
  it('exposes strictly two MCP tools: send_message and cowoo', () => {
    expect(COWOO_BRIDGE_MCP_TOOLS.map((tool) => tool.name)).toEqual([
      COWOO_BRIDGE_TOOL_NAMES.sendMessage,
      COWOO_BRIDGE_TOOL_NAMES.cowoo
    ])
  })

  it('routes send_message to POST /api/threads/:threadId/publications with Idempotency-Key', async () => {
    const requests: Array<{ url: string; method?: string; headers: Headers; body?: string }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined
      })

      return new Response(JSON.stringify({ message_id: 'pub-1' }), { status: 200 })
    }

    const res = await handleBridgeToolCall({
      baseUrl: 'http://127.0.0.1:4321',
      token: 'turn-token',
      threadId: 'thread-1',
      name: COWOO_BRIDGE_TOOL_NAMES.sendMessage,
      args: { text: 'Hello **team**', reply_to: 'msg-0', wait_for_human: true },
      idempotencyKey: 'idem-1',
      fetchImpl
    })

    expect(res.isError).toBe(false)
    expect(JSON.parse(res.content[0]?.type === 'text' ? res.content[0].text : '{}')).toEqual({
      message_id: 'pub-1'
    })
    expect(requests[0]?.url).toBe('http://127.0.0.1:4321/api/threads/current/publications')
    expect(requests[0]?.method).toBe('POST')
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer turn-token')
    expect(requests[0]?.headers.get('idempotency-key')).toBe('idem-1')
    expect(JSON.parse(requests[0]?.body ?? '{}')).toEqual({
      text: 'Hello **team**',
      replyTo: 'msg-0',
      waitForHuman: true
    })
  })

  it('executes cowoo CLI commands and returns native image blocks for browser screenshot', async () => {
    const capturedUrls: string[] = []
    const fetchImpl: typeof fetch = async (input) => {
      capturedUrls.push(String(input))
      if (String(input).includes('/api/browser/screenshot')) {
        return new Response(
          JSON.stringify({ type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }),
          { status: 200 }
        )
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    }

    const shot = await handleBridgeToolCall({
      baseUrl: 'http://127.0.0.1:4321',
      token: 'turn-token',
      threadId: 'thread-1',
      name: COWOO_BRIDGE_TOOL_NAMES.cowoo,
      args: { args: ['browser', 'screenshot'] },
      fetchImpl
    })

    expect(shot.isError).toBeFalsy()
    expect(capturedUrls[0]).toContain('/api/browser/screenshot?format=mcp')
    expect(shot.content[0]).toEqual({
      type: 'image',
      data: 'iVBORw0KGgo=',
      mimeType: 'image/png'
    })
  })

  it('forwards idempotencyKey from MCP bridge to Idempotency-Key header for thread create', async () => {
    const requests: Array<{ url: string; method?: string; headers: Headers; body?: string }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({
        url: String(input),
        method: init?.method,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined
      })

      return new Response(
        JSON.stringify({
          thread_id: 't-1',
          title: 'Web Debug',
          link: 'cowoo-thread:p-1/t-1',
          local_workspace_subpath: 'apps/web'
        }),
        { status: 201 }
      )
    }

    const res = await handleBridgeToolCall({
      baseUrl: 'http://127.0.0.1:4321',
      token: 'turn-token',
      threadId: 'thread-1',
      name: COWOO_BRIDGE_TOOL_NAMES.cowoo,
      args: {
        args: [
          'thread',
          'create',
          '--title',
          'Web Debug',
          '--subdir',
          'apps/web',
          '--opening-message',
          '@Dev check header'
        ]
      },
      idempotencyKey: 'bridge-idem-99',
      fetchImpl
    })

    expect(res.isError).toBe(false)
    expect(requests[0]?.url).toBe('http://127.0.0.1:4321/api/projects/current/threads')
    expect(requests[0]?.method).toBe('POST')
    expect(requests[0]?.headers.get('idempotency-key')).toBe('bridge-idem-99')
    expect(JSON.parse(requests[0]?.body ?? '{}')).toEqual({
      title: 'Web Debug',
      localWorkspace: { mode: 'existing', path: 'apps/web' },
      openingMessages: ['@Dev check header']
    })
  })
})
