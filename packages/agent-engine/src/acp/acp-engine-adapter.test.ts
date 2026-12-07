import { describe, expect, it, vi } from 'vitest'
import { AcpEngineAdapter } from './acp-engine-adapter.js'

type Handlers = {
  onNotification(method: string, params: unknown): void
  onRequest(method: string, params: unknown): Promise<unknown>
}
let handlers: Handlers
const { launch, request } = vi.hoisted(() => ({ launch: vi.fn(), request: vi.fn() }))
vi.mock('../jsonrpc-stdio-client.js', () => ({
  JsonRpcStdioClient: class {
    constructor(command: string, args: string[], _opts: unknown, callbacks: Handlers) {
      handlers = callbacks
      launch(command, args)
    }
    request = request
    close() {}
  }
}))

describe('ACP engine presets', () => {
  it.each([
    ['antigravity', 'agy', ['acp']],
    ['acp_custom', 'configured-acp', ['acp']],
    ['custom:Agent', 'configured-acp', []],
    ['opencode', 'opencode', ['acp']],
    ['cursor', 'agent', ['acp']],
    ['deepseek_harness', 'dsh', ['--profile', 'acp']],
    ['codebuddy', 'codebuddy', ['--acp']]
  ] as const)('launches %s and reconnects its native session', async (engine, command, args) => {
    request
      .mockReset()
      .mockImplementation(async (method) =>
        method === 'initialize'
          ? { agentCapabilities: { sessionCapabilities: { resume: {} } } }
          : {}
      )
    const events = await Array.fromAsync(
      new AcpEngineAdapter().runTurn({
        engine,
        cwd: process.cwd(),
        prompt: 'Hello',
        systemContext: '',
        resumeHandle: { transport: 'acp', engine, nativeSessionId: 'previous' },
        extraArgs: ['--extra'],
        ...(command === 'configured-acp' && { executableOverride: command }),
        signal: new AbortController().signal
      })
    )
    expect(launch).toHaveBeenLastCalledWith(command, [...args, '--extra'])
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      'initialize',
      'session/resume',
      'session/prompt'
    ])
    expect(events.at(-1)?.type).toBe('turn_complete')
  })
})

const ask = (sessionId: string, kind: string) =>
  handlers.onRequest('session/request_permission', {
    sessionId,
    toolCall: { title: 'Read file' },
    options: [{ optionId: 'choice', name: 'Allow', kind }]
  })
const say = (sessionId: string, text: string) =>
  handlers.onNotification('session/update', {
    sessionId,
    update: { sessionUpdate: 'agent_message_chunk', content: { text } }
  })

it('isolates ACP replay and child output and only grants one-time permission in full access', async () => {
  const replies: unknown[] = []
  request.mockReset().mockImplementation(async (method) => {
    if (method === 'initialize') return { agentCapabilities: { loadSession: true } }
    if (method === 'session/load') say('parent', 'old reply')
    if (method === 'session/prompt') {
      say('child', 'child reply')
      say('parent', 'parent reply')
      replies.push(
        await ask('child', 'allow_once'),
        await ask('parent', 'allow_once'),
        await ask('parent', 'allow_always')
      )
    }
    return {}
  })
  const adapter = new AcpEngineAdapter()
  const events = []
  for await (const evt of adapter.runTurn({
    engine: 'cursor',
    cwd: process.cwd(),
    prompt: 'Review',
    systemContext: '',
    permissionMode: 'full-access',
    resumeHandle: { engine: 'cursor', transport: 'acp', nativeSessionId: 'parent' },
    signal: new AbortController().signal
  })) {
    events.push(evt)
    if (evt.type === 'permission_request')
      await adapter.respondInteraction(evt.requestId, { kind: 'approval', decision: 'deny' })
  }
  expect(events.filter((e) => e.type === 'message_delta')).toEqual([
    { type: 'message_delta', text: 'parent reply' }
  ])
  expect(events.filter((e) => e.type === 'permission_request')).toHaveLength(1)
  expect(replies).toEqual([
    { outcome: { outcome: 'cancelled' } },
    { outcome: { outcome: 'selected', optionId: 'choice' } },
    { outcome: { outcome: 'cancelled' } }
  ])
})

it('requires confirmation of a native ACP permission change before sending the prompt', async () => {
  request
    .mockReset()
    .mockImplementation(async (method) =>
      method === 'session/new'
        ? { sessionId: 's', configOptions: [{ id: 'mode', currentValue: 'fullAccess' }] }
        : {}
    )
  const events = await Array.fromAsync(
    new AcpEngineAdapter().runTurn({
      engine: 'codebuddy',
      cwd: process.cwd(),
      prompt: 'Review',
      systemContext: '',
      permissionMode: 'ask',
      signal: new AbortController().signal
    })
  )
  expect(events.at(-1)).toMatchObject({ type: 'error', recoverable: false })
  expect(request.mock.calls.map(([method]) => method)).toEqual([
    'initialize',
    'session/new',
    'session/set_config_option'
  ])
})

it.each(['unsupported', 'busy', 'fork', 'invalid-fork'] as const)(
  'preserves the original ACP session during %s recovery',
  async (scenario) => {
    request.mockReset().mockImplementation(async (method) => {
      if (method === 'initialize')
        return {
          agentCapabilities:
            scenario === 'unsupported'
              ? {}
              : { loadSession: true, sessionCapabilities: { fork: {} } }
        }
      if (method === 'session/load') throw new Error('Session is locked by another client')
      if (method === 'session/fork')
        return { sessionId: scenario === 'invalid-fork' ? 'old' : 'copy' }
      return {}
    })
    const events = await Array.fromAsync(
      new AcpEngineAdapter().runTurn({
        engine: 'cursor',
        cwd: process.cwd(),
        prompt: 'continue',
        systemContext: '',
        forkSession: scenario.includes('fork'),
        resumeHandle: { engine: 'cursor', transport: 'acp', nativeSessionId: 'old' },
        signal: new AbortController().signal
      })
    )
    expect(request.mock.calls.map(([method]) => method)).not.toContain('session/new')
    if (scenario === 'fork') {
      expect(events[0]).toEqual({ type: 'session_init', nativeSessionId: 'copy' })
      expect(request).toHaveBeenCalledWith(
        'session/prompt',
        expect.objectContaining({ sessionId: 'copy' }),
        expect.anything()
      )
    } else {
      expect(events).toMatchObject([
        {
          type: 'error',
          resumeFailure: scenario === 'busy' ? 'busy' : 'failed',
          canFork: scenario !== 'unsupported'
        }
      ])
      expect(request.mock.calls.map(([method]) => method)).not.toContain('session/prompt')
    }
  }
)
