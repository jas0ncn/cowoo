import { describe, expect, it } from 'vitest'
import { buildCodexLaunchArgs } from './codex-launch-args.js'
import { normalizeCodexNotification, parseCodexTokenUsage } from './codex-event-normalizer.js'

describe('CodexAppServerAdapter normalization & isolation', () => {
  it('fills in a command first supplied on completion', () => {
    const item = { id: 'c', type: 'commandExecution' }
    expect(normalizeCodexNotification('item/started', { item })[0]).toMatchObject({ name: 'shell' })
    expect(
      normalizeCodexNotification('item/completed', { item: { ...item, command: 'git status' } })
    ).toEqual([
      { type: 'tool_update', toolCallId: 'c', input: 'git status' },
      { type: 'tool_end', toolCallId: 'c', status: 'ok' }
    ])
  })

  it('receives native thread names', () => {
    expect(
      normalizeCodexNotification('thread/name/updated', {
        threadId: 't',
        threadName: 'Fix startup'
      })
    ).toEqual([{ type: 'session_title', title: 'Fix startup' }])
  })

  it('preapproves all built-in Cowoo tools when automatic approval is enabled', () => {
    const toolNames = [
      'create_agent',
      'delete_memory',
      'handoff_to_agent',
      'list_memories',
      'read_memory',
      'read_session_context',
      'search_session_context',
      'set_thread_title',
      'setup_thread_worktree',
      'update_identity',
      'write_memory'
    ]
    const mcpSpec = {
      name: 'cowoo',
      command: 'node',
      args: ['shim'],
      env: {},
      autoApproveTools: toolNames
    }
    const approvals = (enabled: boolean) =>
      buildCodexLaunchArgs({ mcpSpecs: [mcpSpec], autoApprovePermissions: enabled }).filter((arg) =>
        arg.includes('.approval_mode=')
      )

    expect(approvals(false)).toEqual([])
    expect(approvals(true)).toEqual(
      toolNames.map((tool) => `mcp_servers.cowoo.tools.${tool}.approval_mode="approve"`)
    )

    const withAlwaysApproved = {
      ...mcpSpec,
      autoApproveTools: [...toolNames, 'search_thread_attachment'],
      alwaysAutoApproveTools: ['list_thread_attachments', 'search_thread_attachment']
    }
    const alwaysOnly = buildCodexLaunchArgs({
      mcpSpecs: [withAlwaysApproved],
      autoApprovePermissions: false
    }).filter((arg) => arg.includes('.approval_mode='))
    expect(alwaysOnly).toEqual([
      'mcp_servers.cowoo.tools.list_thread_attachments.approval_mode="approve"',
      'mcp_servers.cowoo.tools.search_thread_attachment.approval_mode="approve"'
    ])
    const deduped = buildCodexLaunchArgs({
      mcpSpecs: [withAlwaysApproved],
      autoApprovePermissions: true
    }).filter((arg) => arg.includes('.approval_mode='))
    expect(deduped.filter((arg) => arg.includes('search_thread_attachment'))).toHaveLength(1)
  })

  it('preserves the reason a Cowoo memory call failed', () => {
    expect(
      normalizeCodexNotification('item/completed', {
        item: {
          type: 'mcpToolCall',
          id: 'memory',
          status: 'failed',
          error: { message: 'Approval required' }
        }
      })
    ).toEqual([
      { type: 'tool_end', toolCallId: 'memory', status: 'error', output: 'Approval required' }
    ])
  })

  it('disables memories with supported app-server arguments', () => {
    const args = buildCodexLaunchArgs({})
    expect(args).toContain('app-server')
    expect(args).toContain('features.memories=false')
    expect(args).not.toContain('--skip-git-repo-check')
  })

  it('normalizes reasoning, message deltas, tool lifecycle, and turn completion', () => {
    expect(
      normalizeCodexNotification('item/reasoning/summaryTextDelta', { delta: 'Analyzing...' })
    ).toEqual([{ type: 'thinking_delta', text: 'Analyzing...' }])

    expect(
      normalizeCodexNotification('item/agentMessage/delta', { delta: 'Fixed the endpoint.' })
    ).toEqual([{ type: 'message_delta', text: 'Fixed the endpoint.' }])

    expect(
      normalizeCodexNotification('item/started', {
        item: { id: 'cmd-1', type: 'commandExecution', command: 'pnpm test' }
      })
    ).toEqual([
      {
        type: 'tool_start',
        toolCallId: 'cmd-1',
        name: 'shell',
        input: 'pnpm test'
      }
    ])

    expect(
      normalizeCodexNotification('item/completed', {
        item: {
          id: 'cmd-1',
          type: 'commandExecution',
          status: 'completed',
          aggregatedOutput: 'PASS'
        }
      })
    ).toEqual([
      {
        type: 'tool_end',
        toolCallId: 'cmd-1',
        status: 'ok',
        output: 'PASS'
      }
    ])

    expect(normalizeCodexNotification('turn/completed', { turn: { status: 'completed' } })).toEqual(
      [{ type: 'turn_complete' }]
    )
  })

  it('maps the last call token usage and model window', () => {
    const last = {
      totalTokens: 52000,
      inputTokens: 50000,
      cachedInputTokens: 40000,
      cacheWriteInputTokens: 0,
      outputTokens: 2000,
      reasoningOutputTokens: 800
    }
    expect(
      parseCodexTokenUsage({
        threadId: 't',
        turnId: 'u',
        tokenUsage: { total: { ...last, totalTokens: 999999 }, last, modelContextWindow: 258000 }
      })
    ).toEqual({
      inputTokens: 10000,
      cacheReadTokens: 40000,
      outputTokens: 2000,
      contextTokens: 52000,
      contextWindow: 258000
    })
    expect(parseCodexTokenUsage({})).toBeNull()
  })
})
