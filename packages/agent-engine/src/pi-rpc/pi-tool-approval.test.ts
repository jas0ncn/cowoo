import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, vi } from 'vitest'
import type { InteractionResponseInput } from '@cowoo/shared'
import { preparePiMcp } from './pi-rpc-mcp.js'
import { routePiDialog } from './pi-event-normalizer.js'
import type { PiRpcClient } from './pi-rpc-client.js'

it('applies the same pre-execution approval to built-in, extension, MCP and nested calls', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-pi-policy-'))
  try {
    const bridge = await preparePiMcp(directory, [], true)
    const hooks = new Map()
    const extension = await import(pathToFileURL(bridge.extension).href)
    extension.default({
      on: (name: string, handler: unknown) => hooks.set(name, handler),
      registerCommand: vi.fn()
    })
    const preflight = hooks.get('tool_call')
    const executed: string[] = []

    const attempt = async (
      name: string,
      confirm: () => Promise<boolean>,
      parent?: string,
      signal = new AbortController().signal
    ) => {
      const result = await preflight(
        { toolName: name, input: { value: name }, parentToolCallId: parent },
        {
          signal,
          ui: { confirm }
        }
      )
      if (!result?.block) executed.push(name)
    }
    await Promise.all([
      attempt('write', async () => false),
      attempt('extension_example', async () => true),
      attempt('mcp__cowoo__write_memory', async () => false, 'outer/1'),
      attempt('bash', async () => {
        throw new Error('timeout')
      }),
      attempt('edit', async () => true, undefined, AbortSignal.abort())
    ])
    expect(executed).toEqual(['extension_example'])

    const send = vi.fn().mockResolvedValue(undefined)
    let answer: (response?: InteractionResponseInput) => Promise<void>
    const request = routePiDialog(
      {
        type: 'extension_ui_request',
        method: 'confirm',
        title: bridge.approvalTitle,
        id: 'native',
        message: JSON.stringify({ name: 'write', input: { path: 'file' } })
      },
      { send } as unknown as PiRpcClient,
      (callback) => {
        answer = callback
        return 'cowoo-id'
      },
      bridge.approvalTitle
    )
    expect(request).toMatchObject({
      type: 'permission_request',
      action: 'write',
      detail: { path: 'file' },
      requestId: 'cowoo-id'
    })
    for (const response of [
      undefined,
      { kind: 'approval', decision: 'deny' },
      { kind: 'approval', decision: 'allow_session' }
    ] as const) {
      await answer!(response)
      expect(send).toHaveBeenLastCalledWith({
        type: 'extension_ui_response',
        id: 'native',
        confirmed: false
      })
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('auto-approves stable alwaysAutoApproveTools in Pi ask mode without bypassing mutating tools', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-pi-always-approve-'))
  try {
    const bridge = await preparePiMcp(
      directory,
      [
        {
          name: 'cowoo',
          command: 'node',
          args: ['shim.js'],
          env: {},
          alwaysAutoApproveTools: ['search_thread_attachment']
        }
      ],
      true
    )
    const hooks = new Map()
    const registeredServers: string[] = []
    const extension = await import(pathToFileURL(bridge.extension).href)
    extension.default({
      on: (name: string, handler: unknown) => hooks.set(name, handler),
      registerMcpServer: (name: string) => registeredServers.push(name),
      registerCommand: vi.fn()
    })
    expect(registeredServers).toEqual(['cowoo'])
    const serverName = registeredServers[0]!
    const preflight = hooks.get('tool_call')
    const confirm = vi.fn().mockResolvedValue(false)
    const ctx = { signal: new AbortController().signal, ui: { confirm } }

    const safeResult = await preflight(
      { toolName: `mcp__${serverName}__search_thread_attachment`, input: {} },
      ctx
    )
    expect(safeResult).toBeUndefined()
    expect(confirm).not.toHaveBeenCalled()

    const mutatingResult = await preflight(
      { toolName: `mcp__${serverName}__write_memory`, input: {} },
      ctx
    )
    expect(mutatingResult?.block).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
