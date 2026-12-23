import { describe, expect, it } from 'vitest'
import type { Message } from '../domain/message-schema.js'
import { applyUnifiedAgentEventToMessage } from './message-event-reducer.js'

function baseAgentMessage(): Message {
  return {
    id: 'msg-1',
    threadId: 'thread-1',
    senderType: 'agent',
    senderAgentId: 'agent-1',
    targetAgentId: null,
    content: '',
    steps: [],
    status: 'streaming',
    usage: null,
    createdAt: 1000,
    completedAt: null
  }
}

describe('applyUnifiedAgentEventToMessage', () => {
  it('keeps late OpenCode shell input across location-only updates', () => {
    let message = baseAgentMessage()
    const toolCallId = 'shell-1'
    for (const event of [
      { type: 'tool_start', toolCallId, name: 'shell' },
      { type: 'tool_update', toolCallId, input: { command: 'git status' } },
      { type: 'tool_update', toolCallId, input: [{ path: 'repo' }] },
      { type: 'tool_end', toolCallId, status: 'ok' }
    ] as const) {
      message = applyUnifiedAgentEventToMessage(message, event)
    }

    expect(message.steps[0]).toMatchObject({ input: { command: 'git status' }, status: 'ok' })
  })

  it('coalesces adjacent thinking_delta chunks into a single thinking step', () => {
    let msg = baseAgentMessage()
    msg = applyUnifiedAgentEventToMessage(
      msg,
      { type: 'thinking_delta', text: 'Inspecting ' },
      1010
    )
    msg = applyUnifiedAgentEventToMessage(msg, { type: 'thinking_delta', text: 'files...' }, 1020)

    expect(msg.steps).toEqual([{ kind: 'thinking', text: 'Inspecting files...', timestamp: 1010 }])
  })

  it('keeps only the latest reply in content and preserves chronological text and tools', () => {
    let msg = baseAgentMessage()
    for (const event of [
      { type: 'message_delta', itemId: 'a', text: 'First\nline' },
      { type: 'tool_start', toolCallId: 'tool', name: 'handoff' },
      { type: 'tool_end', toolCallId: 'tool', status: 'ok' },
      { type: 'message_delta', itemId: 'b', text: 'Second' },
      { type: 'message_delta', itemId: 'c', text: 'Last\n' },
      { type: 'message_delta', itemId: 'c', text: 'line' }
    ] as const)
      msg = applyUnifiedAgentEventToMessage(msg, event)
    expect(msg.steps.map((step) => (step.kind === 'text' ? step.text : step.kind))).toEqual([
      'First\nline',
      'tool',
      'Second',
      'Last\nline'
    ])
    expect(msg.content).toBe('Last\nline')
  })

  it('tracks tool lifecycle, message text, and completion usage', () => {
    let msg = baseAgentMessage()
    msg = applyUnifiedAgentEventToMessage(
      msg,
      { type: 'tool_start', toolCallId: 't1', name: 'Read' },
      1050
    )
    msg = applyUnifiedAgentEventToMessage(
      msg,
      { type: 'tool_update', toolCallId: 't1', input: { filePath: 'a.ts' } },
      1070
    )
    expect(msg.steps).toMatchObject([{ status: 'running', input: { filePath: 'a.ts' } }])
    msg = applyUnifiedAgentEventToMessage(
      msg,
      { type: 'tool_end', toolCallId: 't1', status: 'ok', output: 'done' },
      1100
    )
    msg = applyUnifiedAgentEventToMessage(msg, { type: 'message_delta', text: 'All set.' }, 1120)
    msg = applyUnifiedAgentEventToMessage(
      msg,
      { type: 'turn_complete', usage: { inputTokens: 10, outputTokens: 5 } },
      1150
    )

    expect(msg.status).toBe('done')
    expect(msg.content).toBe('All set.')
    expect(msg.completedAt).toBe(1150)
    expect(msg.usage).toEqual({ inputTokens: 10, outputTokens: 5 })
    expect(msg.steps[0]).toMatchObject({
      kind: 'tool',
      toolCallId: 't1',
      input: { filePath: 'a.ts' },
      status: 'ok',
      output: 'done',
      startedAt: 1050,
      finishedAt: 1100
    })
  })
})
