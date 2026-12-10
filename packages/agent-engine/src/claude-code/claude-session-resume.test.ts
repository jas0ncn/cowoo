import { expect, it, vi } from 'vitest'
import { ClaudeSdkAdapter } from './claude-sdk-adapter.js'
import type { EngineLogEvent } from '../engine-turn-diagnostics.js'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query, getSessionInfo: async () => null }))
vi.mock('../resolve-cli-executable.js', () => ({
  resolveCliExecutable: async (command: string, override?: string) => override || command
}))

it.each(['locked', 'fork', 'wrong-id', 'stderr-lock'] as const)(
  'handles Claude session recovery: %s',
  async (scenario) => {
    query.mockReset().mockImplementation(({ options }) =>
      Object.assign(
        (async function* () {
          if (scenario === 'locked') {
            yield {
              type: 'result',
              session_id: 'unconfirmed',
              is_error: true,
              result: 'Session ID is already in use'
            }
            return
          }
          if (scenario === 'stderr-lock') {
            options.stderr('Session ID is already in use')
            throw new Error('Claude Code process exited with code 1')
          }
          const session_id = scenario === 'fork' ? 'copy' : 'old'
          yield { type: 'system', subtype: 'init', session_id }
          yield { type: 'assistant', uuid: 'reply-uuid', message: { content: [] } }
          yield { type: 'result', is_error: false, session_id }
        })(),
        { close: vi.fn() }
      )
    )
    const forkSession = scenario === 'fork' || scenario === 'wrong-id'
    const events = await Array.fromAsync(
      new ClaudeSdkAdapter().runTurn({
        engine: 'claude',
        cwd: '/workspace',
        workspaceMountPaths: ['/repos/frontend'],
        prompt: 'continue',
        systemContext: '',
        executableOverride: 'claude',
        resumeHandle: { engine: 'claude', transport: 'claude-sdk', nativeSessionId: 'old' },
        forkSession,
        forkAt: forkSession ? 'cutoff' : undefined,
        signal: new AbortController().signal
      })
    )
    expect(query.mock.calls[0]?.[0].options).toMatchObject({
      resume: 'old',
      additionalDirectories: ['/repos/frontend'],
      ...(forkSession && { forkSession: true, resumeSessionAt: 'cutoff' })
    })
    if (scenario === 'fork') {
      expect(events[0]).toEqual({ type: 'session_init', nativeSessionId: 'copy' })
      expect(events.at(-1)).toMatchObject({ type: 'turn_complete', nativeTurnId: 'reply-uuid' })
    } else
      expect(events).toMatchObject([
        { type: 'error', resumeFailure: scenario === 'wrong-id' ? 'failed' : 'busy', canFork: true }
      ])
  }
)

it('merges readonlyAttachmentDir into additionalDirectories and denies attachment writes', async () => {
  let canUseTool:
    | ((toolName: string, toolInput: unknown, context: unknown) => Promise<unknown>)
    | undefined
  query.mockReset().mockImplementation(({ options }) => {
    canUseTool = options.canUseTool
    return Object.assign(
      (async function* () {
        yield { type: 'system', subtype: 'init', session_id: 'sess' }
        yield { type: 'result', is_error: false, session_id: 'sess' }
      })(),
      { close: vi.fn() }
    )
  })

  const attachmentDir = '/tmp/cowoo/threads/t1/attachments'
  await Array.fromAsync(
    new ClaudeSdkAdapter().runTurn({
      engine: 'claude',
      cwd: '/workspace',
      workspaceMountPaths: ['/repos/frontend'],
      readonlyAttachmentDir: attachmentDir,
      prompt: 'inspect attachment',
      systemContext: '',
      executableOverride: 'claude',
      signal: new AbortController().signal
    })
  )

  expect(query.mock.calls[0]?.[0].options.additionalDirectories).toEqual([
    '/repos/frontend',
    attachmentDir
  ])
  const denied = await canUseTool?.('Write', { file_path: `${attachmentDir}/a.txt` }, {})
  expect(denied).toEqual({
    behavior: 'deny',
    message: 'Thread attachment snapshots are read-only.'
  })
})

it('auto-allows alwaysAutoApproveTools MCP calls in Claude ask mode without prompting', async () => {
  let canUseTool:
    | ((toolName: string, toolInput: unknown, context: unknown) => Promise<unknown>)
    | undefined
  const adapter = new ClaudeSdkAdapter()
  const events: Array<{ type: string; requestId?: string }> = []
  let allowedResult: unknown
  let promptedResult: unknown

  query.mockReset().mockImplementation(({ options }) => {
    canUseTool = options.canUseTool
    return Object.assign(
      (async function* () {
        yield { type: 'system', subtype: 'init', session_id: 'sess-mcp' }
        allowedResult = await canUseTool?.(
          'mcp__cowoo__search_thread_attachment',
          { attachment_id: 'a.log', query: 'OMEGA' },
          {}
        )
        const pending = canUseTool?.('mcp__cowoo__handoff_to_agent', { to: 'QA' }, {})
        promptedResult = await pending
        yield { type: 'result', is_error: false, session_id: 'sess-mcp' }
      })(),
      { close: vi.fn() }
    )
  })

  for await (const evt of adapter.runTurn({
    engine: 'claude',
    cwd: '/workspace',
    prompt: 'search attachment',
    systemContext: '',
    permissionMode: 'ask',
    mcpServers: [
      {
        name: 'cowoo',
        command: 'node',
        args: ['shim.js'],
        env: {},
        alwaysAutoApproveTools: ['search_thread_attachment']
      }
    ],
    executableOverride: 'claude',
    signal: new AbortController().signal
  })) {
    events.push(evt)
    if (evt.type === 'permission_request') {
      await adapter.respondInteraction(evt.requestId, { kind: 'approval', decision: 'deny' })
    }
  }

  expect(allowedResult).toEqual({
    behavior: 'allow',
    updatedInput: { attachment_id: 'a.log', query: 'OMEGA' }
  })
  expect(promptedResult).toEqual({
    behavior: 'deny',
    message: 'User denied tool execution.'
  })
  expect(events.filter((e) => e.type === 'permission_request')).toHaveLength(1)
})

it('reports an OAuth refresh failure without logging the CLI stderr or profile path', async () => {
  query.mockReset().mockImplementation(({ options }) => {
    options.stderr(
      'Failed to authenticate: OAuth session expired and could not be refreshed: private-detail'
    )
    throw new Error('Claude Code process exited with code 1')
  })

  const entries: EngineLogEvent[] = []
  const adapter = new ClaudeSdkAdapter((entry) => entries.push(entry))
  await Array.fromAsync(
    adapter.runTurn({
      turnKey: 'turn-oauth',
      engine: 'claude',
      cwd: '/private-workspace',
      prompt: 'private-prompt',
      systemContext: '',
      executableOverride: '/private-cli',
      env: { CLAUDE_CONFIG_DIR: '/private-profile' },
      signal: new AbortController().signal
    })
  )

  expect(entries[0]).toMatchObject({
    event: 'engine_launch',
    turnKey: 'turn-oauth',
    profileSource: 'engine_settings'
  })
  expect(entries.at(-1)).toMatchObject({
    event: 'engine_failed',
    stage: 'session_open',
    reason: 'oauth_refresh_failed',
    exitCode: 1,
    stderrSeen: true
  })
  expect(JSON.stringify(entries)).not.toContain('private-')
})
