import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { describe, expect, it, vi } from 'vitest'
import {
  buildClaudeIsolationEnv,
  ClaudeSdkAdapter,
  createClaudeNormalizerState,
  normalizeClaudeSdkMessage,
  toolTargetsReadonlyAttachmentDir
} from './claude-sdk-adapter.js'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query, getSessionInfo: async () => undefined }))

it('injects a high-priority prompt and keeps the SDK query open through an earlier result', async () => {
  query.mockImplementationOnce(({ prompt }: { prompt: AsyncIterable<SDKUserMessage> }) => {
    const messages = prompt[Symbol.asyncIterator]()
    async function* respond() {
      const first = (await messages.next()).value as SDKUserMessage
      yield {
        type: 'system',
        subtype: 'init',
        session_id: 'session',
        user_message_uuids: [first.uuid]
      }
      const next = (await messages.next()).value as SDKUserMessage
      expect(next).toMatchObject({
        priority: 'now',
        session_id: 'session',
        message: { content: 'Change course' }
      })
      yield { type: 'result', session_id: 'session', user_message_uuid: first.uuid }
      yield { type: 'command_lifecycle', state: 'queued', command_uuid: next.uuid }
      yield { type: 'result', session_id: 'session', user_message_uuid: next.uuid }
      expect((await messages.next()).done).toBe(true)
    }
    return Object.assign(respond(), { close: () => {} })
  })
  const adapter = new ClaudeSdkAdapter()
  const turn = adapter.runTurn({
    engine: 'claude',
    turnKey: 'active',
    executableOverride: '/mock/claude',
    cwd: '/workspace',
    systemContext: '',
    prompt: 'Start',
    signal: new AbortController().signal
  })
  const events = turn[Symbol.asyncIterator]()
  expect((await events.next()).value).toEqual({ type: 'session_init', nativeSessionId: 'session' })
  expect(await adapter.steerTurn('active', 'Change course', '/workspace')).toBe('accepted')
  expect(await Array.fromAsync({ [Symbol.asyncIterator]: () => events })).toEqual([
    { type: 'session_init', nativeSessionId: 'session' },
    expect.objectContaining({ type: 'turn_complete' })
  ])
})

describe('ClaudeSdkAdapter normalization & isolation', () => {
  it('forces CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 in subprocess env', () => {
    const env = buildClaudeIsolationEnv({ PATH: '/usr/bin', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '0' })
    expect(env['CLAUDE_CODE_DISABLE_AUTO_MEMORY']).toBe('1')
    expect(env['PATH']).toBe('/usr/bin')
  })

  it('normalizes init, thinking, text delta, tool_use, tool_result, and completion events', () => {
    const state = createClaudeNormalizerState()

    expect(
      normalizeClaudeSdkMessage(
        { type: 'system', subtype: 'init', session_id: 'sess-123' } as unknown as SDKMessage,
        state
      )
    ).toEqual([{ type: 'session_init', nativeSessionId: 'sess-123' }])

    expect(
      normalizeClaudeSdkMessage(
        {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            delta: { type: 'thinking_delta', thinking: 'Checking...' }
          }
        } as unknown as SDKMessage,
        state
      )
    ).toEqual([{ type: 'thinking_delta', text: 'Checking...' }])

    expect(
      normalizeClaudeSdkMessage(
        {
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello!' } }
        } as unknown as SDKMessage,
        state
      )
    ).toEqual([{ type: 'message_delta', text: 'Hello!' }])

    // Assistant block after stream text_delta should not duplicate text, but must emit tool_start.
    expect(
      normalizeClaudeSdkMessage(
        {
          type: 'assistant',
          message: {
            content: [
              { type: 'text', text: 'Hello!' },
              { type: 'tool_use', id: 'tu-1', name: 'Read', input: { file_path: 'README.md' } }
            ]
          }
        } as unknown as SDKMessage,
        state
      )
    ).toEqual([
      {
        type: 'tool_start',
        toolCallId: 'tu-1',
        name: 'Read',
        input: { file_path: 'README.md' }
      }
    ])

    expect(
      normalizeClaudeSdkMessage(
        {
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: 'ok', is_error: false }]
          }
        } as unknown as SDKMessage,
        state
      )
    ).toEqual([{ type: 'tool_end', toolCallId: 'tu-1', status: 'ok', output: 'ok' }])

    expect(
      normalizeClaudeSdkMessage(
        {
          type: 'result',
          is_error: false,
          session_id: 'sess-123',
          total_cost_usd: 0.0042,
          usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 50 }
        } as unknown as SDKMessage,
        state
      )
    ).toEqual([
      { type: 'session_init', nativeSessionId: 'sess-123' },
      {
        type: 'turn_complete',
        usage: {
          inputTokens: 100,
          outputTokens: 40,
          cacheReadTokens: 50,
          contextTokens: 190,
          costUsd: 0.0042
        }
      }
    ])
  })

  it('ignores child frames before they mutate parent streaming and tool state', () => {
    const state = createClaudeNormalizerState()
    state.streamMessageId = 'parent'
    state.sawStreamTextDelta = true
    const frames = [
      { type: 'stream_event', event: { type: 'message_start', message: { id: 'child' } } },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'child reply' } }
      },
      {
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 'child-tool', name: 'Bash' }] }
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'child-tool', content: 'done' }] }
      }
    ]
    for (const frame of frames)
      expect(
        normalizeClaudeSdkMessage(
          { ...frame, parent_tool_use_id: 'delegate' } as unknown as SDKMessage,
          state
        )
      ).toEqual([])
    expect(state.streamMessageId).toBe('parent')
    expect(state.sawStreamTextDelta).toBe(true)
    expect(state.seenToolUseIds.size).toBe(0)
  })

  it('reports the last top-level call as context usage instead of the turn total', () => {
    const state = createClaudeNormalizerState()
    const assistant = (usage: Record<string, number>, parent?: string) =>
      normalizeClaudeSdkMessage(
        {
          type: 'assistant',
          parent_tool_use_id: parent ?? null,
          message: { content: [], usage }
        } as unknown as SDKMessage,
        state
      )
    assistant({
      input_tokens: 5,
      cache_creation_input_tokens: 1000,
      cache_read_input_tokens: 0,
      output_tokens: 20
    })
    assistant({
      input_tokens: 8,
      cache_creation_input_tokens: 30,
      cache_read_input_tokens: 1000,
      output_tokens: 12
    })
    assistant({ input_tokens: 9000, output_tokens: 1 }, 'task-1')
    const [complete] = normalizeClaudeSdkMessage(
      { type: 'result', is_error: false, usage: { input_tokens: 9999 } } as unknown as SDKMessage,
      state
    )
    expect(complete).toEqual({
      type: 'turn_complete',
      usage: {
        inputTokens: 38,
        outputTokens: 12,
        cacheReadTokens: 1000,
        contextTokens: 1050,
        costUsd: undefined
      }
    })
  })

  it('detects write tool targets inside the readonly attachment directory', () => {
    const dir = '/Users/me/.cowoo/threads/t1/attachments'
    expect(
      toolTargetsReadonlyAttachmentDir({ file_path: `${dir}/uuid.txt` }, '/workspace', dir)
    ).toBe(true)
    expect(
      toolTargetsReadonlyAttachmentDir(
        { file_path: 'attachments/uuid.txt' },
        '/Users/me/.cowoo/threads/t1',
        dir
      )
    ).toBe(true)
    expect(
      toolTargetsReadonlyAttachmentDir({ file_path: '/workspace/src/a.ts' }, '/workspace', dir)
    ).toBe(false)
  })
})

it('keeps one Claude query while routing questions to the current turn only', async () => {
  const session: import('../engine-adapter-contract.js').EngineSession = { invalidate: vi.fn() }
  const adapter = new ClaudeSdkAdapter()
  const close = vi.fn()
  const prompts: string[] = []
  query.mockReset().mockImplementation(({ prompt, options }) => {
    async function* respond() {
      for await (const item of prompt) {
        prompts.push(item.message.content)
        yield {
          type: 'system',
          subtype: 'init',
          session_id: 'session',
          user_message_uuids: [item.uuid]
        }
        if (prompts.length === 1) {
          yield {
            type: 'stream_event',
            user_message_uuid: item.uuid,
            event: { type: 'message_start', message: { id: 'unfinished' } }
          }
        }
        if (prompts.length === 2) {
          yield {
            type: 'stream_event',
            event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'old text' } }
          }
          yield { type: 'stream_event', event: { type: 'message_stop' } }
          const answer = await options.canUseTool('Write', { file_path: 'out' }, {})
          expect(answer.behavior).toBe('allow')
        }
        yield { type: 'result', session_id: 'session', user_message_uuid: item.uuid }
      }
    }
    return Object.assign(respond(), { close })
  })
  const controller = new AbortController()
  const input = {
    session,
    engine: 'claude' as const,
    cwd: '/workspace',
    executableOverride: '/mock/claude',
    systemContext: '',
    prompt: 'one',
    signal: controller.signal
  }
  try {
    const first = await Array.fromAsync(adapter.runTurn(input))
    expect(first.at(-1)?.type).toBe('turn_complete')
    controller.abort()
    const events = []
    for await (const event of adapter.runTurn({
      ...input,
      prompt: 'two',
      signal: new AbortController().signal,
      resumeHandle: { engine: 'claude', transport: 'claude-sdk', nativeSessionId: 'session' }
    })) {
      events.push(event.type)
      if (event.type === 'permission_request')
        await adapter.respondInteraction(event.requestId, {
          kind: 'approval',
          decision: 'allow_once'
        })
    }
    expect(events).not.toContain('message_delta')
    expect(events).toContain('permission_request')
    expect(events.at(-1)).toBe('turn_complete')
    expect(prompts).toEqual(['one', 'two'])
    expect(query).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
  } finally {
    await session.resource?.close()
  }
  expect(close).toHaveBeenCalledOnce()
})

it('ignores stale Claude messages and results with single and grouped UUIDs on a reused query', async () => {
  const session: import('../engine-adapter-contract.js').EngineSession = { invalidate: vi.fn() }
  query.mockReset().mockImplementation(({ prompt }: { prompt: AsyncIterable<SDKUserMessage> }) => {
    async function* respond() {
      let previous: string | undefined
      for await (const item of prompt) {
        if (previous) {
          yield {
            type: 'assistant',
            uuid: 'old',
            user_message_uuid: previous,
            message: {
              content: [
                { type: 'text', text: 'old answer' },
                { type: 'tool_use', id: 'old-tool', name: 'Read', input: {} }
              ],
              usage: { input_tokens: 123 }
            }
          }
          yield {
            type: 'stream_event',
            user_message_uuids: [previous],
            event: {
              type: 'content_block_delta',
              delta: { type: 'thinking_delta', thinking: 'late' }
            }
          }
          yield {
            type: 'stream_event',
            user_message_uuid: previous,
            event: { type: 'message_start', message: { id: 'old-stream' } }
          }
          yield {
            type: 'stream_event',
            parent_tool_use_id: 'child',
            event: { type: 'message_start', message: { id: 'child-stream' } }
          }
          yield {
            type: 'stream_event',
            event: {
              type: 'content_block_delta',
              delta: { type: 'thinking_delta', thinking: 'stale thought' }
            }
          }
          yield {
            type: 'stream_event',
            event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'old text' } }
          }
          yield { type: 'stream_event', event: { type: 'message_stop' } }
          yield { type: 'result', session_id: 'same', user_message_uuid: previous }
          yield {
            type: 'result',
            session_id: 'same',
            is_error: true,
            user_message_uuids: [previous]
          }
          yield {
            type: 'stream_event',
            event: { type: 'message_start', message: { id: 'current-stream' } }
          }
          yield {
            type: 'stream_event',
            event: {
              type: 'content_block_delta',
              delta: { type: 'thinking_delta', thinking: 'current thought' }
            }
          }
          yield { type: 'stream_event', event: { type: 'message_stop' } }
          yield {
            type: 'assistant',
            uuid: 'current',
            message: { content: [{ type: 'text', text: 'current answer' }] }
          }
        }
        previous = item.uuid
        yield {
          type: 'result',
          session_id: 'same',
          user_message_uuids: [item.uuid],
          usage: { input_tokens: 7 }
        }
      }
    }
    return Object.assign(respond(), { close: vi.fn() })
  })
  const adapter = new ClaudeSdkAdapter()
  const input = {
    session,
    engine: 'claude' as const,
    cwd: '/workspace',
    executableOverride: '/mock/claude',
    systemContext: '',
    prompt: 'one',
    signal: new AbortController().signal
  }
  try {
    await Array.fromAsync(adapter.runTurn(input))
    const events = await Array.fromAsync(
      adapter.runTurn({
        ...input,
        prompt: 'two',
        resumeHandle: { engine: 'claude', transport: 'claude-sdk', nativeSessionId: 'same' }
      })
    )
    expect(events.map((event) => event.type)).toEqual([
      'thinking_delta',
      'message_delta',
      'session_init',
      'turn_complete'
    ])
    expect(events[0]).toMatchObject({ text: 'current thought' })
    expect(events[1]).toMatchObject({ text: 'current answer' })
    expect(events.at(-1)).toMatchObject({ nativeTurnId: 'current', usage: { inputTokens: 7 } })
  } finally {
    await session.resource?.close()
  }
})
