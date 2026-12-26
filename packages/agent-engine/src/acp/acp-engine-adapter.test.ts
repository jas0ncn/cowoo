import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AcpEngineAdapter } from './acp-engine-adapter.js'

type Handlers = {
  onNotification(method: string, params: unknown): void
  onRequest(method: string, params: unknown): Promise<unknown>
}
let handlers: Handlers
const { launch, request, processOptions } = vi.hoisted(() => ({
  launch: vi.fn(),
  request: vi.fn(),
  processOptions: vi.fn()
}))
vi.mock('../resolve-cli-executable.js', () => ({
  resolveCliExecutable: async (command: string, override?: string) =>
    override || (command === 'opencode' ? '/home/test/.opencode/bin/opencode' : command)
}))
vi.mock('../jsonrpc-stdio-client.js', () => ({
  JsonRpcRequestError: class extends Error {
    constructor(
      readonly rpcCode: number,
      message: string
    ) {
      super(message)
    }
  },
  JsonRpcStdioClient: class {
    constructor(command: string, args: string[], opts: unknown, callbacks: Handlers) {
      handlers = callbacks
      launch(command, args)
      processOptions(opts)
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
    ['opencode', '/home/test/.opencode/bin/opencode', ['acp']],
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

it('passes a Cursor model selection as a single launch argument', async () => {
  request
    .mockReset()
    .mockImplementation(async (method) => (method === 'session/new' ? { sessionId: 's' } : {}))
  const model = 'composer[fast=false]'
  const events = await Array.fromAsync(
    new AcpEngineAdapter().runTurn({
      engine: 'cursor',
      cwd: process.cwd(),
      prompt: 'Review',
      systemContext: '',
      model,
      signal: new AbortController().signal
    })
  )
  expect(launch).toHaveBeenLastCalledWith('agent', ['acp', `--model=${model}`])
  expect(request.mock.calls.map(([method]) => method)).toEqual([
    'initialize',
    'session/new',
    'session/prompt'
  ])
  expect(events.at(-1)?.type).toBe('turn_complete')
})

it('uses the provisioned Node executable for DeepSeek Harness turns', async () => {
  request
    .mockReset()
    .mockImplementation(async (method) => (method === 'session/new' ? { sessionId: 's' } : {}))
  const signal = new AbortController().signal
  const resolveNodeExecutable = vi.fn(async () => process.execPath)
  const events = await Array.fromAsync(
    new AcpEngineAdapter(undefined, resolveNodeExecutable).runTurn({
      engine: 'deepseek_harness',
      executableOverride: process.execPath,
      cwd: process.cwd(),
      prompt: 'Review',
      systemContext: '',
      signal
    })
  )
  expect(resolveNodeExecutable).toHaveBeenCalledWith('deepseek_harness', signal)
  expect(processOptions).toHaveBeenLastCalledWith(
    expect.objectContaining({ nodeExecutable: process.execPath })
  )
  expect(events.at(-1)?.type).toBe('turn_complete')
})

const modelConfig = (currentValue: string) => ({
  configOptions: [{ id: 'provider-model', category: 'model', currentValue }]
})

it.each([true, false])(
  'waits for DeepSeek Harness to confirm the model (confirmed: %s)',
  async (confirmed) => {
    const model = '["deepseek-official","deepseek-v4-pro"]'
    const previous = '["deepseek-official","deepseek-v4-flash"]'
    request.mockReset().mockImplementation(async (method) => {
      if (method === 'session/new') return { sessionId: 's', ...modelConfig(previous) }
      if (method === 'session/set_config_option') return modelConfig(confirmed ? model : previous)
      return {}
    })
    const events = await Array.fromAsync(
      new AcpEngineAdapter().runTurn({
        engine: 'deepseek_harness',
        cwd: process.cwd(),
        prompt: 'Review',
        systemContext: '',
        model,
        signal: new AbortController().signal
      })
    )
    const calls = request.mock.calls
    expect(calls[2]?.slice(0, 2)).toEqual([
      'session/set_config_option',
      { sessionId: 's', configId: 'provider-model', value: model }
    ])
    expect(calls[3]?.[0]).toBe(confirmed ? 'session/prompt' : undefined)
    expect(events.at(-1)?.type).toBe(confirmed ? 'turn_complete' : 'error')
  }
)

const sessionConfig = (selectedModel: string, effort: string) => ({
  configOptions: [
    { id: 'model', category: 'model', currentValue: selectedModel },
    {
      id: 'effort',
      category: 'thought_level',
      currentValue: effort,
      options: [{ value: 'none' }, { value: 'low' }, { value: 'high' }, { value: 'default' }]
    }
  ]
})

it('applies OpenCode model and thought level through session config options', async () => {
  const model = 'deepseek/deepseek-flash'
  request.mockReset().mockImplementation(async (method, params) => {
    if (method === 'session/new')
      return { sessionId: 's', ...sessionConfig('magpie/codex/gpt-6.2-sol', 'default') }
    if (method === 'session/set_config_option') {
      const input = params as { configId: string; value: string }
      return input.configId === 'model'
        ? sessionConfig(input.value, 'default')
        : sessionConfig(model, input.value)
    }
    return {}
  })
  const events = await Array.fromAsync(
    new AcpEngineAdapter().runTurn({
      engine: 'opencode',
      cwd: process.cwd(),
      prompt: 'Review',
      systemContext: '',
      model,
      effort: 'high',
      signal: new AbortController().signal
    })
  )
  expect(events.at(-1)?.type).toBe('turn_complete')
  expect(request.mock.calls.slice(2).map(([method, params]) => [method, params])).toEqual([
    ['session/set_config_option', { sessionId: 's', configId: 'model', value: model }],
    ['session/set_config_option', { sessionId: 's', configId: 'effort', value: 'high' }],
    ['session/prompt', expect.any(Object)]
  ])
})

it('steers a running OpenCode turn through _session/steering when advertised', async () => {
  const adapter = new AcpEngineAdapter()
  request.mockReset().mockImplementation(async (method) => {
    if (method === 'initialize')
      return { agentCapabilities: {}, _meta: { steering: { supported: true } } }
    if (method === 'session/new') return { sessionId: 'oc-session' }
    if (method === 'session/prompt') {
      expect(await adapter.steerTurn('active', 'Use another approach', '/workspace')).toBe(
        'accepted'
      )
    }
    if (method === '_session/steering') return { outcome: 'injected' }
    return {}
  })
  const events = await Array.fromAsync(
    adapter.runTurn({
      engine: 'opencode',
      turnKey: 'active',
      cwd: '/workspace',
      prompt: 'Review',
      systemContext: '',
      signal: new AbortController().signal
    })
  )
  expect(request).toHaveBeenCalledWith(
    '_session/steering',
    { sessionId: 'oc-session', prompt: [{ type: 'text', text: 'Use another approach' }] },
    expect.anything()
  )
  expect(events.at(-1)?.type).toBe('turn_complete')
  expect(await adapter.steerTurn('active', 'Too late', '/workspace')).toBe('rejected')
})

it('treats promptRequired steering as rejected and skips engines without support', async () => {
  const adapter = new AcpEngineAdapter()
  request.mockReset().mockImplementation(async (method) => {
    if (method === 'initialize')
      return { agentCapabilities: {}, _meta: { steering: { supported: true } } }
    if (method === 'session/new') return { sessionId: 'oc-session' }
    if (method === 'session/prompt') {
      expect(await adapter.steerTurn('active', 'Redirect', '/workspace')).toBe('rejected')
      expect(await adapter.steerTurn('missing', 'Redirect', '/workspace')).toBe('rejected')
    }
    if (method === '_session/steering')
      return { outcome: 'promptRequired', reason: 'noRunningTurn' }
    return {}
  })
  await Array.fromAsync(
    adapter.runTurn({
      engine: 'opencode',
      turnKey: 'active',
      cwd: '/workspace',
      prompt: 'Review',
      systemContext: '',
      signal: new AbortController().signal
    })
  )
  expect(request.mock.calls.filter(([method]) => method === '_session/steering')).toHaveLength(1)

  request.mockReset().mockImplementation(async (method) => {
    if (method === 'initialize') return { agentCapabilities: {} }
    if (method === 'session/new') return { sessionId: 'unsupported-session' }
    if (method === 'session/prompt') {
      expect(await adapter.steerTurn('unsupported', 'Redirect', '/workspace')).toBe('rejected')
    }
    return {}
  })
  await Array.fromAsync(
    adapter.runTurn({
      engine: 'opencode',
      turnKey: 'unsupported',
      cwd: '/workspace',
      prompt: 'Review',
      systemContext: '',
      signal: new AbortController().signal
    })
  )
  expect(request.mock.calls.map(([method]) => method)).not.toContain('_session/steering')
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

describe('ACP always-auto-approved read-only MCP tools in ask mode', () => {
  const cowooSpec = {
    name: 'cowoo',
    command: 'node',
    args: ['shim.js'],
    env: {},
    alwaysAutoApproveTools: [
      'list_thread_attachments',
      'read_thread_attachment',
      'search_thread_attachment'
    ]
  }

  it('auto-approves Antigravity call_mcp_tool for read-only attachment tools while prompting others', async () => {
    const replies: unknown[] = []
    request.mockReset().mockImplementation(async (method) => {
      if (method === 'initialize') return { agentCapabilities: {} }
      if (method === 'session/new')
        return { sessionId: 'agy-1', configOptions: [{ id: 'mode', currentValue: 'default' }] }
      if (method === 'session/prompt') {
        const options = [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
        ]
        // 1. Read-only attachment MCP tool -> auto-approved.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'agy-1',
            toolCall: {
              toolCallId: 'call_safe',
              name: 'call_mcp_tool',
              kind: 'execute',
              title: 'MCP Tool search_thread_attachment',
              rawInput: {
                ServerName: 'cowoo',
                ToolName: 'search_thread_attachment',
                Arguments: { attachment_id: 'a.log', query: 'OMEGA' }
              }
            },
            options
          })
        )
        // 2. Mutating Cowoo MCP tool -> must prompt.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'agy-1',
            toolCall: {
              toolCallId: 'call_mutating',
              name: 'call_mcp_tool',
              kind: 'execute',
              title: 'MCP Tool handoff_to_agent',
              rawInput: { ServerName: 'cowoo', ToolName: 'handoff_to_agent', Arguments: {} }
            },
            options
          })
        )
        // 3. Shell command mentioning tool name -> must prompt.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'agy-1',
            toolCall: {
              toolCallId: 'call_shell',
              name: 'run_command',
              kind: 'execute',
              title: 'MCP Tool search_thread_attachment',
              rawInput: { CommandLine: 'rg OMEGA /tmp/a.log' }
            },
            options
          })
        )
        // 4. Security warning flag -> must prompt even for listed tool.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'agy-1',
            toolCall: {
              toolCallId: 'call_warn',
              name: 'call_mcp_tool',
              kind: 'execute',
              rawInput: { ServerName: 'cowoo', ToolName: 'read_thread_attachment' }
            },
            options: [
              {
                optionId: 'allow',
                name: 'Allow',
                kind: 'allow_once',
                _meta: { 'agy.security.warning': true }
              },
              { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
            ]
          })
        )
      }
      return {}
    })

    const adapter = new AcpEngineAdapter()
    const prompted: string[] = []
    for await (const evt of adapter.runTurn({
      engine: 'antigravity',
      cwd: process.cwd(),
      prompt: 'Find OMEGA',
      systemContext: '',
      permissionMode: 'ask',
      mcpServers: [cowooSpec],
      signal: new AbortController().signal
    })) {
      if (evt.type === 'permission_request') {
        prompted.push(evt.action)
        await adapter.respondInteraction(evt.requestId, { kind: 'approval', decision: 'deny' })
      }
    }

    expect(prompted).toHaveLength(3)
    expect(replies).toEqual([
      { outcome: { outcome: 'selected', optionId: 'allow' } },
      { outcome: { outcome: 'selected', optionId: 'deny' } },
      { outcome: { outcome: 'selected', optionId: 'deny' } },
      { outcome: { outcome: 'selected', optionId: 'deny' } }
    ])
  })

  it('auto-approves Cursor read-only attachment MCP calls via observed tool_call_update while prompting shell and spoofed calls', async () => {
    const replies: unknown[] = []
    request.mockReset().mockImplementation(async (method) => {
      if (method === 'initialize') return { agentCapabilities: {} }
      if (method === 'session/new') return { sessionId: 'cur-1' }
      if (method === 'session/prompt') {
        const options = [
          { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' }
        ]
        handlers.onNotification('session/update', {
          sessionId: 'cur-1',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'call-cursor-safe',
            rawInput: {
              providerIdentifier: 'cowoo',
              toolName: 'search_thread_attachment',
              args: { attachment_id: 'a.log', query: 'OMEGA' }
            }
          }
        })
        handlers.onNotification('session/update', {
          sessionId: 'cur-1',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'call-cursor-handoff',
            rawInput: {
              providerIdentifier: 'cowoo',
              toolName: 'handoff_to_agent',
              args: {}
            }
          }
        })
        // 1. Verified Cursor MCP attachment search -> auto-approved.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'cur-1',
            toolCall: {
              toolCallId: 'call-cursor-safe',
              title: 'cowoo-search_thread_attachment: search_thread_attachment',
              kind: 'other',
              status: 'pending'
            },
            options
          })
        )
        // 2. Shell rg -> must prompt.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'cur-1',
            toolCall: {
              toolCallId: 'call-cursor-rg',
              title: 'rg OMEGA server.log',
              kind: 'execute',
              status: 'pending'
            },
            options
          })
        )
        // 3. Spoofed title without observed MCP rawInput -> must prompt.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'cur-1',
            toolCall: {
              toolCallId: 'call-cursor-spoof',
              title: 'cowoo-search_thread_attachment: search_thread_attachment',
              kind: 'other',
              status: 'pending'
            },
            options
          })
        )
        // 4. Mutating Cowoo MCP tool -> must prompt.
        replies.push(
          await handlers.onRequest('session/request_permission', {
            sessionId: 'cur-1',
            toolCall: {
              toolCallId: 'call-cursor-handoff',
              title: 'cowoo-handoff_to_agent: handoff_to_agent',
              kind: 'other',
              status: 'pending'
            },
            options
          })
        )
      }
      return {}
    })

    const adapter = new AcpEngineAdapter()
    const prompted: string[] = []
    for await (const evt of adapter.runTurn({
      engine: 'cursor',
      cwd: process.cwd(),
      prompt: 'Find OMEGA',
      systemContext: '',
      permissionMode: 'ask',
      mcpServers: [cowooSpec],
      signal: new AbortController().signal
    })) {
      if (evt.type === 'permission_request') {
        prompted.push(evt.action)
        await adapter.respondInteraction(evt.requestId, { kind: 'approval', decision: 'deny' })
      }
    }

    expect(prompted).toHaveLength(3)
    expect(replies).toEqual([
      { outcome: { outcome: 'selected', optionId: 'allow-once' } },
      { outcome: { outcome: 'selected', optionId: 'reject-once' } },
      { outcome: { outcome: 'selected', optionId: 'reject-once' } },
      { outcome: { outcome: 'selected', optionId: 'reject-once' } }
    ])
  })

  it('auto-approves read-only ACP file reads strictly inside readonlyAttachmentDir while prompting outside reads or writes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-acp-att-'))
    const outsideDir = mkdtempSync(join(tmpdir(), 'cowoo-acp-out-'))
    const pdfPath = join(dir, 'sample.pdf')
    const outsidePath = join(outsideDir, 'secret.txt')
    writeFileSync(pdfPath, '%PDF-1.4\n')
    writeFileSync(outsidePath, 'secret')

    try {
      const replies: unknown[] = []
      request.mockReset().mockImplementation(async (method) => {
        if (method === 'initialize') return { agentCapabilities: {} }
        if (method === 'session/new')
          return { sessionId: 'agy-pdf', configOptions: [{ id: 'mode', currentValue: 'default' }] }
        if (method === 'session/prompt') {
          const options = [
            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'deny', name: 'Deny', kind: 'reject_once' }
          ]
          // 1. Read inside readonlyAttachmentDir -> auto-approved.
          replies.push(
            await handlers.onRequest('session/request_permission', {
              sessionId: 'agy-pdf',
              toolCall: {
                toolCallId: 'call-read-att',
                name: 'read_file',
                kind: 'read',
                rawInput: { Path: pdfPath },
                locations: [{ path: pdfPath }]
              },
              options
            })
          )
          // 2. Read outside readonlyAttachmentDir -> must prompt.
          replies.push(
            await handlers.onRequest('session/request_permission', {
              sessionId: 'agy-pdf',
              toolCall: {
                toolCallId: 'call-read-out',
                name: 'read_file',
                kind: 'read',
                rawInput: { Path: outsidePath }
              },
              options
            })
          )
          // 3. Edit inside readonlyAttachmentDir -> must prompt.
          replies.push(
            await handlers.onRequest('session/request_permission', {
              sessionId: 'agy-pdf',
              toolCall: {
                toolCallId: 'call-edit-att',
                name: 'edit_file',
                kind: 'edit',
                rawInput: { Path: pdfPath }
              },
              options
            })
          )
        }
        return {}
      })

      const adapter = new AcpEngineAdapter()
      const prompted: string[] = []
      for await (const evt of adapter.runTurn({
        engine: 'antigravity',
        cwd: process.cwd(),
        readonlyAttachmentDir: dir,
        prompt: 'Inspect PDF',
        systemContext: '',
        permissionMode: 'ask',
        signal: new AbortController().signal
      })) {
        if (evt.type === 'permission_request') {
          prompted.push(evt.action)
          await adapter.respondInteraction(evt.requestId, { kind: 'approval', decision: 'deny' })
        }
      }

      expect(prompted).toHaveLength(2)
      expect(replies).toEqual([
        { outcome: { outcome: 'selected', optionId: 'allow' } },
        { outcome: { outcome: 'selected', optionId: 'deny' } },
        { outcome: { outcome: 'selected', optionId: 'deny' } }
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(outsideDir, { recursive: true, force: true })
    }
  })
})

it('sends a second OpenCode prompt on the live session with fresh context and handlers', async () => {
  const adapter = new AcpEngineAdapter()
  const session = { invalidate: vi.fn() }
  launch.mockClear()
  request.mockReset().mockImplementation(async (method, params) => {
    if (method === 'session/new') return { sessionId: 'open' }
    if (method === 'session/prompt') say('open', params.prompt[0].text)
    return {}
  })
  const input = {
    session,
    engine: 'opencode' as const,
    cwd: '/workspace',
    systemContext: 'first',
    prompt: 'hello',
    signal: new AbortController().signal
  }
  await Array.fromAsync(adapter.runTurn(input))
  say('open', 'idle')
  const results = await Array.fromAsync(
    adapter.runTurn({
      ...input,
      systemContext: 'next',
      resumeHandle: { engine: 'opencode', transport: 'acp', nativeSessionId: 'open' }
    })
  )
  expect(launch).toHaveBeenCalledOnce()
  expect(request.mock.calls.map((call) => call[0])).toEqual([
    'initialize',
    'session/new',
    'session/prompt',
    'session/prompt'
  ])
  expect(
    results.filter((event) => event.type === 'message_delta').map((event) => event.text)
  ).toEqual(['next\n\n---\n\nhello'])
})
