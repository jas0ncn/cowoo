import { describe, expect, it } from 'vitest'
import { normalizeAcpSessionUpdate, parseAcpUsageUpdate } from './acp-event-normalizer.js'

describe('normalizeAcpSessionUpdate', () => {
  it('recognizes command input behind an ACP execution title', () => {
    const rawInput = { command: ['git', 'status'] }
    const update = {
      sessionUpdate: 'tool_call',
      toolCallId: 'c',
      title: 'Inspect changes',
      kind: 'execute',
      rawInput
    }
    expect(normalizeAcpSessionUpdate({ update })).toEqual([
      { type: 'tool_start', toolCallId: 'c', name: 'shell', input: rawInput }
    ])
  })

  it('receives native session names and ignores metadata-only updates', () => {
    const update = { sessionUpdate: 'session_info_update', title: 'Fix startup' }
    expect(normalizeAcpSessionUpdate({ update })).toEqual([
      { type: 'session_title', title: 'Fix startup' }
    ])
    expect(normalizeAcpSessionUpdate({ update: { sessionUpdate: 'session_info_update' } })).toEqual(
      []
    )
  })

  it('normalizes thought chunks, message chunks, tool starts, and tool completions', () => {
    expect(
      normalizeAcpSessionUpdate({
        sessionId: 's1',
        update: {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: 'Planning' }
        }
      })
    ).toEqual([{ type: 'thinking_delta', text: 'Planning' }])

    expect(
      normalizeAcpSessionUpdate({
        sessionId: 's1',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done!' } }
      })
    ).toEqual([{ type: 'message_delta', text: 'Done!' }])

    expect(
      normalizeAcpSessionUpdate({
        sessionId: 's1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc-1',
          title: 'read_file',
          rawInput: { path: 'README.md' }
        }
      })
    ).toEqual([
      {
        type: 'tool_start',
        toolCallId: 'tc-1',
        name: 'read_file',
        input: { path: 'README.md' }
      }
    ])

    expect(
      normalizeAcpSessionUpdate({
        sessionId: 's1',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'tc-1',
          status: 'completed',
          content: [{ type: 'text', text: 'file contents' }]
        }
      })
    ).toEqual([
      {
        type: 'tool_end',
        toolCallId: 'tc-1',
        status: 'ok',
        output: 'file contents'
      }
    ])
  })

  it('preserves OpenCode tool parameters received after the pending call', () => {
    const toolCallId = 'read-1'
    const locations = [{ path: '/workspace/tsconfig.json' }]
    const rawInput = { filePath: '/workspace/tsconfig.json' }
    const normalize = (update: Record<string, unknown>) =>
      normalizeAcpSessionUpdate({ update: { toolCallId, ...update } })

    expect(
      normalize({ sessionUpdate: 'tool_call', title: 'read', rawInput: {}, locations: [] })
    ).toEqual([{ type: 'tool_start', toolCallId, name: 'read' }])
    expect(
      normalize({ sessionUpdate: 'tool_call_update', status: 'in_progress', rawInput, locations })
    ).toEqual([{ type: 'tool_update', toolCallId, input: rawInput }])
    expect(normalize({ sessionUpdate: 'tool_call_update', rawInput: {}, locations })).toEqual([
      { type: 'tool_update', toolCallId, input: locations }
    ])
    expect(
      normalize({ sessionUpdate: 'tool_call_update', status: 'completed', rawInput: {} })
    ).toEqual([{ type: 'tool_end', toolCallId, status: 'ok' }])
  })

  it('reads usage_update context size and USD cost', () => {
    const update = { sessionUpdate: 'usage_update', used: 53000, size: 200000 }
    expect(
      parseAcpUsageUpdate({ update: { ...update, cost: { amount: 0.05, currency: 'USD' } } })
    ).toEqual({
      contextTokens: 53000,
      contextWindow: 200000,
      costUsd: 0.05
    })
    expect(
      parseAcpUsageUpdate({ update: { ...update, cost: { amount: 1, currency: 'EUR' } } })
    ).toEqual({
      contextTokens: 53000,
      contextWindow: 200000
    })
    expect(parseAcpUsageUpdate({ update: { sessionUpdate: 'agent_message_chunk' } })).toBeNull()
  })
})
