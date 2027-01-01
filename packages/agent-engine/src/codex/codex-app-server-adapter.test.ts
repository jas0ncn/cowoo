import { describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server-adapter.js'

type Handlers = {
  onNotification(method: string, params: unknown): void
  onRequest(method: string, params: unknown): Promise<unknown>
}
const { request, onTurn, delay, launched, threadPermissions } = vi.hoisted(() => ({
  request: vi.fn(),
  delay: vi.fn(async () => {}),
  onTurn: vi.fn<(handlers: Handlers) => Promise<void | string>>(),
  launched: vi.fn(),
  threadPermissions: vi.fn()
}))
vi.mock('node:timers/promises', () => ({ setTimeout: delay }))
vi.mock('../resolve-cli-executable.js', () => ({
  resolveCliExecutable: async (command: string, override?: string) => override || command
}))
vi.mock('../jsonrpc-stdio-client.js', () => ({
  JsonRpcStdioClient: class {
    constructor(
      command: string,
      args: string[],
      _options: unknown,
      private handlers: Handlers
    ) {
      launched(command, args)
    }
    async request(method: string, params: unknown) {
      request(method, params)
      if (method === 'turn/start') {
        const id = (await onTurn(this.handlers)) || 'new-turn'
        this.handlers.onNotification('turn/completed', {
          threadId: 'session',
          turn: { status: 'completed', id }
        })
        return { turn: { id } }
      }
      const options = params as { permissions?: string; runtimeWorkspaceRoots?: string[] }
      return {
        thread: { id: 'session', turns: [{ id: 'cutoff' }] },
        ...(options?.permissions && {
          activePermissionProfile: { id: options.permissions, extends: null },
          approvalPolicy: 'on-request',
          approvalsReviewer: 'user',
          runtimeWorkspaceRoots: options.runtimeWorkspaceRoots,
          sandbox: { type: 'readOnly', networkAccess: false },
          ...threadPermissions()
        })
      }
    }
    notify() {}
    close() {}
  }
}))

const turnInput = {
  engine: 'codex' as const,
  cwd: '/workspace',
  prompt: 'Review',
  systemContext: '',
  signal: new AbortController().signal
}

it('steers the live Codex turn through turn/steer', async () => {
  const adapter = new CodexAppServerAdapter()
  onTurn.mockImplementationOnce(async ({ onNotification: notify }) => {
    notify('turn/started', { threadId: 'session', turn: { id: 'new-turn' } })
    expect(await adapter.steerTurn('active', 'Use another approach', '/workspace')).toBe('accepted')
  })

  await Array.fromAsync(adapter.runTurn({ ...turnInput, turnKey: 'active' }))
  expect(request).toHaveBeenCalledWith('turn/steer', {
    threadId: 'session',
    expectedTurnId: 'new-turn',
    input: [{ type: 'text', text: 'Use another approach', text_elements: [] }]
  })
  expect(await adapter.steerTurn('active', 'Too late', '/workspace')).toBe('rejected')
})

it('keeps the parent turn open and excludes child notifications after spawnAgent', async () => {
  onTurn.mockImplementationOnce(async ({ onNotification: notify }) => {
    notify('item/started', {
      threadId: 'session',
      item: { id: 'spawn', type: 'collabAgentToolCall', tool: 'spawnAgent' }
    })
    notify('item/agentMessage/delta', { threadId: 'child', delta: 'child text' })
    notify('item/reasoning/textDelta', { threadId: 'child', delta: 'child reasoning' })
    notify('thread/tokenUsage/updated', {
      threadId: 'child',
      tokenUsage: { last: { totalTokens: 99 } }
    })
    notify('turn/completed', { threadId: 'child', turn: { status: 'completed' } })
    notify('item/agentMessage/delta', { threadId: 'session', delta: 'parent summary' })
  })
  const events = await Array.fromAsync(new CodexAppServerAdapter().runTurn(turnInput))
  expect(events).toEqual([
    { type: 'session_init', nativeSessionId: 'session' },
    { type: 'tool_start', name: 'spawnAgent', toolCallId: 'spawn', input: undefined },
    { type: 'message_delta', text: 'parent summary' },
    { type: 'turn_complete', nativeTurnId: 'new-turn' }
  ])
})

it.each(['allow_once', 'allow_session', 'deny'] as const)(
  'returns a typed MCP tool approval for %s',
  async (decision) => {
    let reply: unknown
    onTurn.mockImplementationOnce(async ({ onRequest }) => {
      reply = await onRequest('mcpServer/elicitation/request', {
        threadId: 'session',
        mode: 'form',
        message: 'Open a page?',
        _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session'] },
        requestedSchema: { type: 'object', properties: {} }
      })
    })
    const adapter = new CodexAppServerAdapter()
    for await (const event of adapter.runTurn(turnInput)) {
      if (event.type === 'permission_request')
        await adapter.respondInteraction(event.requestId, { kind: 'approval', decision })
    }
    expect(reply).toEqual({
      action: decision === 'deny' ? 'decline' : 'accept',
      content: null,
      _meta: decision === 'allow_session' ? { persist: 'session' } : null
    })
  }
)

describe('Codex workspace permissions', () => {
  it.each(['start', 'resume', 'fork'] as const)(
    'enforces restricted Ask reads when opening a Codex thread with %s',
    async (operation) => {
      request.mockClear()
      launched.mockClear()
      const events = await Array.fromAsync(
        new CodexAppServerAdapter().runTurn({
          ...turnInput,
          workspaceMountPaths: ['/repos/frontend', '/repos/backend'],
          attachedFolderPaths: ['/outside/folder'],
          readonlyAttachmentDir: '/outside/snapshots',
          permissionMode: 'ask',
          ...(operation !== 'start' && {
            resumeHandle: {
              engine: 'codex',
              transport: 'codex-app-server',
              nativeSessionId: operation === 'fork' ? 'source' : 'session'
            },
            forkSession: operation === 'fork'
          })
        })
      )
      expect(events.at(-1)).toEqual({ type: 'turn_complete', nativeTurnId: 'new-turn' })

      const opened = request.mock.calls.find(([method]) => method === `thread/${operation}`)?.[1]
      const permissions = {
        permissions: expect.stringMatching(/^cowoo-ask-/u),
        runtimeWorkspaceRoots: ['/workspace', '/repos/frontend', '/repos/backend'],
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user'
      }
      expect(opened).toMatchObject(permissions)
      expect(opened).not.toHaveProperty('sandbox')
      expect(request).toHaveBeenCalledWith(
        'turn/start',
        expect.objectContaining({ ...permissions, permissions: opened.permissions })
      )
      expect(launched).toHaveBeenCalledWith(
        'codex',
        expect.arrayContaining([
          `default_permissions="${opened.permissions}"`,
          `permissions.${opened.permissions}.filesystem={ ":minimal" = "read", ":workspace_roots" = { "." = "read" } }`,
          `permissions.${opened.permissions}.network.enabled=false`
        ])
      )
    }
  )

  it.each([
    { activePermissionProfile: null },
    { approvalsReviewer: 'auto_review' },
    { runtimeWorkspaceRoots: ['/outside'] },
    { sandbox: { type: 'dangerFullAccess' } }
  ])('does not start an Ask turn with unconfirmed permissions %j', async (response) => {
    request.mockClear()
    threadPermissions.mockReturnValueOnce(response)
    const events = await Array.fromAsync(
      new CodexAppServerAdapter().runTurn({ ...turnInput, permissionMode: 'ask' })
    )
    expect(events).toEqual([
      {
        type: 'error',
        message:
          'Codex could not enforce workspace-only Ask permissions. Check the Codex version and permission configuration.',
        recoverable: false
      }
    ])
    expect(request.mock.calls.map(([method]) => method)).not.toContain('turn/start')
  })

  it('declines a Codex command approval while keeping the Ask turn restricted', async () => {
    request.mockClear()
    let reply: unknown
    onTurn.mockImplementationOnce(async ({ onRequest }) => {
      reply = await onRequest('item/commandExecution/requestApproval', {
        threadId: 'session',
        command: 'List the external test directory'
      })
    })

    const adapter = new CodexAppServerAdapter()
    for await (const event of adapter.runTurn({ ...turnInput, permissionMode: 'ask' })) {
      if (event.type === 'permission_request')
        await adapter.respondInteraction(event.requestId, { kind: 'approval', decision: 'deny' })
    }
    expect(reply).toEqual({ decision: 'decline' })
    expect(request).toHaveBeenCalledWith(
      'turn/start',
      expect.objectContaining({
        permissions: expect.stringMatching(/^cowoo-ask-/u),
        approvalPolicy: 'on-request',
        runtimeWorkspaceRoots: ['/workspace']
      })
    )
  })

  it('preserves the empty environment for private Codex inference in Ask mode', async () => {
    request.mockClear()
    const events = await Array.fromAsync(
      new CodexAppServerAdapter().runTurn({
        ...turnInput,
        inferenceOnly: true,
        permissionMode: 'ask'
      })
    )
    expect(events.at(-1)).toEqual({ type: 'turn_complete', nativeTurnId: 'new-turn' })
    const workspace = { runtimeWorkspaceRoots: [], environments: [] }
    expect(request).toHaveBeenCalledWith(
      'thread/start',
      expect.objectContaining({ ...workspace, ephemeral: true })
    )
    expect(request).toHaveBeenCalledWith('turn/start', expect.objectContaining(workspace))
  })

  it.each([false, true])('applies the current writable mounts on resume=%s', async (resume) => {
    request.mockClear()
    const events = await Array.fromAsync(
      new CodexAppServerAdapter().runTurn({
        engine: 'codex',
        cwd: '/workspace',
        workspaceMountPaths: ['/repos/frontend', '/repos/backend'],
        prompt: 'Edit a project file',
        systemContext: 'Current workspace',
        signal: new AbortController().signal,
        permissionMode: 'auto',
        ...(resume && {
          resumeHandle: {
            engine: 'codex',
            transport: 'codex-app-server',
            nativeSessionId: 'session'
          }
        })
      })
    )
    expect(events.at(-1)).toEqual({ type: 'turn_complete', nativeTurnId: 'new-turn' })
    expect(request).toHaveBeenCalledWith(
      resume ? 'thread/resume' : 'thread/start',
      expect.objectContaining({
        cwd: '/workspace',
        sandbox: 'workspace-write',
        approvalPolicy: 'on-request',
        approvalsReviewer: 'auto_review',
        config: { 'sandbox_workspace_write.writable_roots': ['/repos/frontend', '/repos/backend'] }
      })
    )
  })

  it('never adds readonlyAttachmentDir to writable_roots', async () => {
    const events = await Array.fromAsync(
      new CodexAppServerAdapter().runTurn({
        engine: 'codex',
        cwd: '/workspace',
        workspaceMountPaths: ['/repos/frontend'],
        readonlyAttachmentDir: '/tmp/cowoo/threads/t1/attachments',
        prompt: 'Read a PDF attachment',
        systemContext: '',
        signal: new AbortController().signal,
        permissionMode: 'auto'
      })
    )
    expect(events.at(-1)).toEqual({ type: 'turn_complete', nativeTurnId: 'new-turn' })
    expect(request).toHaveBeenCalledWith(
      'thread/start',
      expect.objectContaining({
        config: { 'sandbox_workspace_write.writable_roots': ['/repos/frontend'] }
      })
    )
  })
})

it.each([false, true])(
  'retries only the original Codex session after five seconds (still busy=%s)',
  async (stillBusy) => {
    request.mockClear()
    delay.mockClear()
    let attempts = 0
    request.mockImplementation((method) => {
      if (method === 'thread/resume' && (++attempts === 1 || stillBusy))
        throw new Error('already has an active writer')
    })
    try {
      const events = await Array.fromAsync(
        new CodexAppServerAdapter().runTurn({
          ...turnInput,
          resumeHandle: {
            engine: 'codex',
            transport: 'codex-app-server',
            nativeSessionId: 'session'
          }
        })
      )
      expect(attempts).toBe(2)
      expect(delay).toHaveBeenCalledExactlyOnceWith(5000, undefined, { signal: turnInput.signal })
      expect(
        request.mock.calls
          .filter(([method]) => method === 'thread/resume')
          .map(([, params]) => params.threadId)
      ).toEqual(['session', 'session'])
      expect(request.mock.calls.map(([method]) => method)).not.toContain('thread/start')
      if (stillBusy)
        expect(events).toEqual([
          {
            type: 'error',
            message: 'already has an active writer',
            resumeFailure: 'busy',
            canFork: true
          }
        ])
      else expect(events.at(-1)).toEqual({ type: 'turn_complete', nativeTurnId: 'new-turn' })
    } finally {
      request.mockReset()
    }
  }
)

it('passes explicit model and effort to turn/start and omits unset effort', async () => {
  const adapter = new CodexAppServerAdapter()
  request.mockClear()
  await Array.fromAsync(adapter.runTurn({ ...turnInput, model: 'first-model', effort: 'high' }))
  await Array.fromAsync(adapter.runTurn({ ...turnInput, model: 'second-model' }))
  const starts = request.mock.calls.filter(([method]) => method === 'turn/start')
  expect(starts[0]?.[1]).toMatchObject({ model: 'first-model', effort: 'high' })
  expect(starts[1]?.[1]).toMatchObject({ model: 'second-model' })
  expect(starts[1]?.[1]).not.toHaveProperty('effort')
})

it('continues a Codex fork on its own ID without resuming or writing to the source', async () => {
  request.mockClear()
  const events = await Array.fromAsync(
    new CodexAppServerAdapter().runTurn({
      ...turnInput,
      forkSession: true,
      forkAt: 'cutoff',
      resumeHandle: { engine: 'codex', transport: 'codex-app-server', nativeSessionId: 'source' }
    })
  )
  expect(request).toHaveBeenCalledWith(
    'thread/fork',
    expect.objectContaining({ threadId: 'source', lastTurnId: 'cutoff' })
  )
  expect(request).toHaveBeenCalledWith(
    'turn/start',
    expect.objectContaining({ threadId: 'session' })
  )
  expect(events[0]).toEqual({ type: 'session_init', nativeSessionId: 'session' })
  expect(request.mock.calls.map(([method]) => method)).not.toContain('thread/resume')
})

it('refuses to start a turn when the server forks past the checkpoint', async () => {
  request.mockClear()
  const events = await Array.fromAsync(
    new CodexAppServerAdapter().runTurn({
      ...turnInput,
      forkSession: true,
      forkAt: 'earlier',
      resumeHandle: { engine: 'codex', transport: 'codex-app-server', nativeSessionId: 'source' }
    })
  )
  expect(events.at(-1)?.type).toBe('error')
  expect(request.mock.calls.map(([method]) => method)).not.toContain('turn/start')
})

it('reuses the opened Codex thread and ignores late events from the previous turn', async () => {
  const adapter = new CodexAppServerAdapter()
  const session = { invalidate: vi.fn() }
  request.mockClear()
  onTurn.mockImplementationOnce(async () => {})
  await Array.fromAsync(adapter.runTurn({ ...turnInput, session }))
  onTurn.mockImplementationOnce(async ({ onNotification }) => {
    onNotification('turn/completed', {
      threadId: 'session',
      turn: { id: 'new-turn', status: 'completed' }
    })
    onNotification('turn/started', { threadId: 'session', turn: { id: 'second' } })
    onNotification('item/agentMessage/delta', {
      threadId: 'session',
      turnId: 'new-turn',
      delta: 'stale'
    })
    onNotification('item/agentMessage/delta', {
      threadId: 'session',
      turnId: 'second',
      delta: 'fresh'
    })
    onNotification('turn/completed', {
      threadId: 'session',
      turn: { id: 'second', status: 'completed' }
    })
    return 'second'
  })
  const events = await Array.fromAsync(
    adapter.runTurn({
      ...turnInput,
      session,
      turnKey: 'next',
      resumeHandle: { engine: 'codex', transport: 'codex-app-server', nativeSessionId: 'session' }
    })
  )
  expect(events.filter((e) => e.type === 'message_delta').map((e) => e.text)).toEqual(['fresh'])
  expect(events.at(-1)).toMatchObject({ type: 'turn_complete', nativeTurnId: 'second' })
  expect(request.mock.calls.map((c) => c[0])).toEqual([
    'initialize',
    'thread/start',
    'turn/start',
    'turn/start'
  ])
  const [firstTurn, secondTurn] = request.mock.calls
    .filter(([method]) => method === 'turn/start')
    .map(([, params]) => params)
  expect(firstTurn.permissions).toMatch(/^cowoo-ask-/u)
  expect(secondTurn).toMatchObject({
    permissions: firstTurn.permissions,
    runtimeWorkspaceRoots: ['/workspace']
  })
})

it('matches early Codex events to the RPC response across three turns', async () => {
  const adapter = new CodexAppServerAdapter()
  const session = { invalidate: vi.fn() }
  const input = {
    ...turnInput,
    session,
    resumeHandle: {
      engine: 'codex' as const,
      transport: adapter.transport,
      nativeSessionId: 'session'
    }
  }
  for (const id of ['A', 'B']) {
    onTurn.mockImplementationOnce(async () => id)
    await Array.fromAsync(adapter.runTurn(input))
  }
  let stale: Promise<unknown> | undefined
  onTurn.mockImplementationOnce(async ({ onNotification: notify, onRequest }) => {
    notify('turn/started', { threadId: 'session', turn: { id: 'A' } })
    notify('item/agentMessage/delta', { threadId: 'session', turnId: 'A', delta: 'old' })
    stale = onRequest('item/commandExecution/requestApproval', { threadId: 'session', turnId: 'A' })
    notify('turn/completed', { threadId: 'session', turn: { id: 'A', status: 'completed' } })
    notify('item/agentMessage/delta', { threadId: 'session', turnId: 'C', delta: 'early' })
    notify('turn/started', { threadId: 'session', turn: { id: 'C' } })
    notify('item/agentMessage/delta', { threadId: 'session', turnId: 'C', delta: 'current' })
    return 'C'
  })
  const events = await Array.fromAsync(adapter.runTurn(input))
  expect(events.filter((e) => e.type === 'message_delta').map((e) => e.text)).toEqual([
    'early',
    'current'
  ])
  expect(events.some((e) => e.type === 'permission_request')).toBe(false)
  expect(events.at(-1)).toMatchObject({ type: 'turn_complete', nativeTurnId: 'C' })
  await expect(stale).resolves.toEqual({})
})
