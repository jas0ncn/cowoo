import type { AgentTurnInput } from '@cowoo/agent-engine'
import type { WooPlan, WooPreferenceSnapshot } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { handleBridgeToolCall } from '../src/mcp/cowoo-mcp-bridge-tools.js'
import { scriptAcceptanceEngine } from './woo-acceptance-fixtures.js'
import {
  createProject,
  tool,
  profilePath,
  turnCredentials,
  withRunningDaemon,
  wooMessagesPath
} from './woo-acceptance-daemon.js'

async function command<T>(input: AgentTurnInput, args: string[], body?: object): Promise<T> {
  const { origin, token, caller } = turnCredentials(input)
  const result = await handleBridgeToolCall({
    name: 'cowoo',
    baseUrl: origin!,
    token: token!,
    threadId: caller.threadId,
    args: { args: [...args, ...(body ? ['--stdin'] : []), '--json'], stdin: JSON.stringify(body) }
  })
  const message = result.content[0]
  if (message?.type !== 'text') throw new Error('Expected a CLI response')
  if (result.isError) throw new Error(message.text)
  return JSON.parse(message.text) as T
}

it('discovers reminders, retries a timed alert once and rejects a stale cancellation after rescheduling', async () => {
  await withRunningDaemon(async ({ request, waitForMessage }) => {
    const dueAt = Date.now() + 86400000
    const alert = {
      title: 'Review the launch checklist',
      dueAt,
      timeZone: 'Asia/Shanghai',
      operationKey: 'launch-check'
    }
    const later = dueAt + 3600000
    const run = scriptAcceptanceEngine(
      async function* (input) {
        const { tools } = await command<{ tools: { command: string; inputSchema?: unknown }[] }>(
          input,
          ['woo', 'list', '--brief']
        )
        expect(tools.some((t) => t.command === 'cowoo reminder create')).toBe(true)
        expect(tools.every((t) => !t.inputSchema)).toBe(true)
        expect(await command(input, ['woo', 'list', 'reminder', 'create'])).toMatchObject({
          tools: [{ inputSchema: { properties: { dueAt: expect.any(Object) } } }]
        })
        const first = await command<WooPlan>(input, ['reminder', 'create'], alert)
        expect(first).toMatchObject({ dueAt, timeZone: alert.timeZone, revision: 1 })
        expect(await command(input, ['reminder', 'create'], alert)).toEqual(first)
        yield { type: 'message_delta', text: 'Reminder scheduled.' }
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        const { items } = await command<{ items: WooPlan[] }>(input, ['reminder', 'list'])
        expect(items).toHaveLength(1)
        const { id, revision } = items[0]!
        expect(
          await command(input, ['reminder', 'update'], { id, revision, changes: { dueAt: later } })
        ).toMatchObject({ revision: 2, dueAt: later })
        await expect(command(input, ['reminder', 'cancel'], { id, revision })).rejects.toThrow(
          /revision conflict/i
        )
        expect(await command(input, ['reminder', 'get', id])).toMatchObject({
          revision: 2,
          status: 'active',
          dueAt: later
        })
        yield { type: 'message_delta', text: 'Moved one hour later.' }
        yield { type: 'turn_complete' }
      }
    )
    await request(
      wooMessagesPath,
      'POST',
      { content: 'Remind me to review the launch checklist at ' + new Date(dueAt).toISOString() },
      201
    )
    await waitForMessage(wooMessagesPath, 'Reminder scheduled.')
    await request(wooMessagesPath, 'POST', { content: 'Move that reminder one hour later.' }, 201)
    await waitForMessage(wooMessagesPath, 'Moved one hour later.')
    expect((await request('/api/woo/items/reminder/list', 'POST', {})).items).toMatchObject([
      { dueAt: later, status: 'active' }
    ])
    expect(run).toHaveBeenCalledTimes(2)
  })
}, 20000)

const requestDirectTone = async (input: AgentTurnInput) => {
  const current = await command<Pick<WooPreferenceSnapshot, 'preferences' | 'revision'>>(input, [
    'profile',
    'get'
  ])
  return command(input, ['profile', 'update'], {
    preferences: { ...current.preferences, tone: 'direct' },
    revision: current.revision,
    operationId: 'change-tone'
  })
}

it('distinguishes pending profile changes from durable updates and reflects desktop undo on the next turn', async () => {
  await withRunningDaemon(async ({ request, waitForMessage }) => {
    const { settings } = await request('/api/settings/woo')
    await request('/api/settings/woo', 'PUT', { ...settings, permissionMode: 'full-access' })
    const initial = await request(profilePath)
    const preferences = { ...initial.preferences, name: 'Alex', tone: 'warm' }
    await request(profilePath, 'PUT', { preferences, revision: initial.revision })
    scriptAcceptanceEngine(
      async function* (input) {
        expect(await requestDirectTone(input)).toMatchObject({ status: 'pending' })
        yield { type: 'message_delta', text: 'Which tone would you like?' }
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(await requestDirectTone(input)).toMatchObject({ status: 'updated', field: 'tone' })
        yield { type: 'message_delta', text: 'Updated tone.' }
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.systemContext).toContain('Tone: direct')
        yield { type: 'message_delta', text: 'Direct.' }
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.systemContext).toContain('Tone: warm')
        expect(input.systemContext).not.toContain('Tone: direct')
        yield { type: 'message_delta', text: 'Warm.' }
        yield { type: 'turn_complete' }
      }
    )
    async function exchange(content: string, answer: string) {
      await request(wooMessagesPath, 'POST', { content }, 201)
      await waitForMessage(wooMessagesPath, answer)
    }
    const receipt = '/api/owner/memories/receipt'
    await exchange('Change how you talk to me', 'Which tone would you like?')
    expect(await request(receipt)).toBeNull()
    expect((await request(profilePath)).preferences).toEqual(preferences)
    await exchange('From now on, be direct.', 'Updated tone.')
    const { id, revision, previousOperationId } = await request(receipt)
    expect(id).toBe('profile')
    await exchange('What tone is active?', 'Direct.')
    const undo = { id, revision, previousOperationId, operationId: 'restore-tone' }
    await request('/api/owner/profile/undo', 'POST', undo)
    await request('/api/owner/profile/undo', 'POST', undo, 409)
    expect(await request(receipt)).toBeNull()
    expect((await request(profilePath)).preferences).toEqual(preferences)
    await exchange('How about now?', 'Warm.')
  })
}, 20000)

it('leaves the owner profile intact after a denied approval in ask mode', async () => {
  await withRunningDaemon(async ({ request, waitForMessage }) => {
    const { settings } = await request('/api/settings/woo')
    await request('/api/settings/woo', 'PUT', { ...settings, permissionMode: 'ask' })
    const initial = await request(profilePath)
    const before = await request(profilePath, 'PUT', {
      preferences: { ...initial.preferences, name: 'Alex', tone: 'warm' },
      revision: initial.revision
    })
    scriptAcceptanceEngine(async function* (input) {
      expect(input.permissionMode).toBe('ask')
      await expect(requestDirectTone(input)).rejects.toThrow(/denied by user/i)
      yield { type: 'message_delta', text: 'Your tone setting is unchanged.' }
      yield { type: 'turn_complete' }
    })
    await request(wooMessagesPath, 'POST', { content: 'Be direct' }, 201)
    const approval = await vi.waitFor(
      async () => {
        const { interactions } = await request('/api/woo/interactions')
        expect(interactions).toHaveLength(1)
        return interactions[0]
      },
      { timeout: 5000 }
    )
    await request('/api/interactions/' + approval.requestId + '/respond', 'POST', {
      kind: 'approval',
      decision: 'deny'
    })
    await waitForMessage(wooMessagesPath, 'Your tone setting is unchanged.')
    expect(await request(profilePath)).toEqual(before)
    expect(await request('/api/owner/memories/receipt')).toBeNull()
  })
}, 15000)

it('follows paginated task evidence and previews a weekly briefing for just one project', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage } = harness
    const launch = await createProject(harness, 'Launch')
    const other = await createProject(harness, 'Maintenance')
    const { thread: release } = await request(
      '/api/projects/' + launch.project.id + '/threads',
      'POST',
      { title: 'Release readiness' },
      201
    )
    const { thread: patch } = await request(
      '/api/projects/' + other.project.id + '/threads',
      'POST',
      { title: 'Patch queue' },
      201
    )
    type Page = {
      threads: { link: string; projectId: string; threadId: string }[]
      nextOffset: number | null
    }
    scriptAcceptanceEngine(async function* (input) {
      const first = await command<Page>(input, ['work', 'overview', '--limit', '1'])
      expect(first.nextOffset).toBe(1)
      const second = await command<Page>(input, [
        'work',
        'overview',
        '--limit',
        '1',
        '--offset',
        '1'
      ])
      expect(second.nextOffset).toBeNull()
      const tasks = first.threads.concat(second.threads)
      expect(new Set(tasks.map((x) => x.projectId))).toEqual(
        new Set([launch.project.id, other.project.id])
      )
      expect(tasks.map((t) => t.threadId)).not.toContain(launch.thread.id)
      const task = tasks.find((x) => x.projectId === launch.project.id)!
      expect(await command(input, ['work', 'evidence'], { link: task.link })).toMatchObject({
        projectName: 'Launch',
        threadId: release.id
      })
      const briefing = await command<WooPlan>(input, ['briefing', 'create'], {
        projectId: task.projectId,
        operationKey: 'weekly',
        title: 'Launch review',
        description: 'Review blockers',
        dueAt: Date.now() + 86400000,
        recurrence: 'weekly',
        timeZone: 'UTC'
      })
      const preview = await command(input, ['briefing', 'preview', briefing.id])
      expect(preview).toMatchObject({ focus: 'Review blockers', threads: [{ link: task.link }] })
      expect(JSON.stringify(preview)).not.toContain(patch.id)
      yield { type: 'message_delta', text: 'Scheduled a weekly Launch review.' }
      yield { type: 'turn_complete' }
    })
    await request(
      wooMessagesPath,
      'POST',
      {
        content:
          'Check both projects and set up a weekly briefing on Launch blockers, starting tomorrow at this time.'
      },
      201
    )
    await waitForMessage(wooMessagesPath, 'Scheduled a weekly Launch review.')
    expect((await request('/api/woo/items/briefing/list', 'POST', {})).items).toMatchObject([
      { projectId: launch.project.id, recurrence: 'weekly' }
    ])
  })
}, 15000)

it('accepts an explicit first preference after skipped setup and undoes to an unset profile', async () => {
  await withRunningDaemon(async ({ request, waitForMessage }) => {
    const settingsPath = '/api/settings/woo'
    const { settings } = await request(settingsPath)
    await request(settingsPath, 'PUT', { ...settings, permissionMode: 'full-access' })
    const initial = await request(profilePath)
    expect(initial.revision).toBe(0)
    scriptAcceptanceEngine(
      async function* (input) {
        expect(input.systemContext).not.toContain('Private owner preferences for Woo only')
        expect(await requestDirectTone(input)).toMatchObject({ status: 'updated', revision: 1 })
        yield { type: 'message_delta', text: 'Direct tone saved.' }
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.systemContext).not.toContain('Private owner preferences for Woo only')
        yield { type: 'message_delta', text: 'No saved profile.' }
        yield { type: 'turn_complete' }
      }
    )
    await request(
      wooMessagesPath,
      'POST',
      { content: '\u4ee5\u540e\u56de\u590d\u6211\u76f4\u63a5\u4e00\u70b9' },
      201
    )
    await waitForMessage(wooMessagesPath, 'Direct tone saved.')
    expect((await request(profilePath)).preferences).toEqual({
      ...initial.preferences,
      tone: 'direct'
    })
    const { id, revision, previousOperationId } = await request('/api/owner/memories/receipt')
    await request('/api/owner/profile/undo', 'POST', {
      id,
      revision,
      previousOperationId,
      operationId: 'reset'
    })
    expect(await request(profilePath)).toMatchObject({
      preferences: initial.preferences,
      revision: 2
    })
    await request(wooMessagesPath, 'POST', { content: 'What preferences have I set?' }, 201)
    await waitForMessage(wooMessagesPath, 'No saved profile.')
  })
}, 15000)

it('lets a local Lead escalate once through the bundled CLI without publishing the private report', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage, history } = harness
    const { settings } = await request('/api/settings/woo')
    await request('/api/settings/woo', 'PUT', { ...settings, dailyReviewEnabled: true })
    const { project, manager } = await createProject(harness, 'Venue')
    const { thread } = await request(
      '/api/projects/' + project.id + '/threads',
      'POST',
      { title: 'Venue check' },
      201
    )
    const path = '/api/threads/' + thread.id + '/messages'
    const run = scriptAcceptanceEngine(
      async function* (input) {
        const threadLink = 'cowoo-thread:' + project.id + '/' + thread.id
        expect(input.systemContext).toContain(threadLink)
        const report = {
          threadLink,
          facts: 'The venue is closed.',
          impact: 'Two launches need a backup.'
        }
        for (const status of ['accepted', 'duplicate']) {
          expect(await command(input, ['woo', 'report'], report)).toEqual({ status })
        }
        await tool(input, 'send_message', { text: 'Choose a backup venue.' })
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.prompt).toContain('Two launches need a backup.')
        await tool(input, 'publish_woo_update', { text: 'One decision for both launches.' })
        yield { type: 'turn_complete' }
      }
    )
    await request(
      path,
      'POST',
      { content: '@Lead Assess the risk.', targetAgentId: manager.id },
      201
    )
    await waitForMessage(path, 'Choose a backup venue.')
    expect(JSON.stringify(await history(path))).not.toContain('Two launches')
    await waitForMessage(wooMessagesPath, 'One decision for both launches.')
    expect(run).toHaveBeenCalledTimes(2)
  })
}, 15000)

it('keeps chat responsive during the one-time private model review', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage, history } = harness
    const { project, manager } = await createProject(harness, 'Launch')
    const { thread } = await request(
      '/api/projects/' + project.id + '/threads',
      'POST',
      { title: 'Review milestones' },
      201
    )
    const messages = '/api/threads/' + thread.id + '/messages'
    const path = '/api/woo/look-back'
    const pending = Promise.withResolvers<void>()
    const run = scriptAcceptanceEngine(
      async function* (input) {
        await tool(input, 'send_message', { text: 'Ready.' })
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.prompt).toContain('Review milestones')
        expect(input.prompt).not.toContain('Read this later')
        expect(input.mcpServers).toBeUndefined()
        expect(input.resumeHandle).toBeUndefined()
        expect(input.permissionMode).toBe('ask')
        expect(input.model).toBe('test-review-model')
        await pending.promise
        yield { type: 'message_delta', text: '{"threads":[],"notes":[]}' }
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.prompt).toContain('Can we chat?')
        yield { type: 'message_delta', text: 'Of course.' }
        yield { type: 'turn_complete' }
      }
    )
    await request(
      messages,
      'POST',
      { targetAgentId: manager.id, content: '@Lead Read this later.' },
      201
    )
    await waitForMessage(messages, 'Ready.')
    const { settings } = await request('/api/settings/woo')
    await request('/api/settings/woo', 'PUT', { ...settings, model: 'test-review-model' })
    try {
      expect(await request(path, 'POST', { enabled: true })).toEqual({ enabled: true })
      await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
      await request(path, 'POST', { enabled: true })
      expect(await request(path)).toBe('running')
      await request(wooMessagesPath, 'POST', { content: 'Can we chat?' }, 201)
      await waitForMessage(wooMessagesPath, 'Of course.')
    } finally {
      pending.resolve()
    }
    await vi.waitFor(async () => expect(await request(path)).toBe('completed'))
    expect(run).toHaveBeenCalledTimes(3)
    expect((await history(wooMessagesPath)).map((m) => m.content)).toEqual([
      'Can we chat?',
      'Of course.'
    ])
  })
}, 15000)

it('keeps Woo warm across owner messages with fresh time and active-turn credentials', async () => {
  const close = vi.fn()
  await withRunningDaemon(async ({ request, waitForMessage }) => {
    const inputs: AgentTurnInput[] = []
    async function* respond(input: AgentTurnInput) {
      inputs.push(input)
      if (input.session) input.session.resource ??= { close }
      yield { type: 'session_init' as const, nativeSessionId: 'owner-session' }
      yield { type: 'message_delta' as const, text: 'Reply ' + inputs.length }
      yield { type: 'turn_complete' as const }
    }
    scriptAcceptanceEngine(respond, respond)
    for (const n of [1, 2]) {
      await request(wooMessagesPath, 'POST', { content: 'Hello ' + n }, 201)
      await waitForMessage(wooMessagesPath, 'Reply ' + n)
    }
    const [first, second] = inputs
    expect(first!.session).toBeDefined()
    expect(second!.resumeHandle?.nativeSessionId).toBe('owner-session')
    expect(second!.systemContext).toBe(first!.systemContext)
    expect(second!.session).toBe(first!.session)
    expect(second!.prompt.match(/Unix milliseconds: (\d+)/)?.[1]).not.toBe(
      first!.prompt.match(/Unix milliseconds: (\d+)/)?.[1]
    )
    expect(close).not.toHaveBeenCalled()
  })
  expect(close).toHaveBeenCalledOnce()
})

it('learns a plain addressed request via the MCP bridge and respects withdrawal on the next Lead turn', async () => {
  await withRunningDaemon(async (harness) => {
    const { request, waitForMessage } = harness
    const { project, manager } = await createProject(harness, 'Team habits')
    const { thread } = await request(
      '/api/projects/' + project.id + '/threads',
      'POST',
      { title: 'Release' },
      201
    )
    const path = '/api/threads/' + thread.id + '/messages'
    const send = async (content: string, reply: string) => {
      await request(
        path,
        'POST',
        { content: '@' + manager.name + ' ' + content, targetAgentId: manager.id },
        201
      )
      await waitForMessage(path, reply)
    }
    const habitLine = 'independently reviewable commits'
    const run = scriptAcceptanceEngine(
      async function* (input) {
        expect(input.systemContext).toContain('memory observe-user')
        for (const flags of [[], ['--idempotency-key', 'duplicate']]) {
          expect(
            await command(input, ['memory', 'observe-user', ...flags], { habit: 'small_commits' })
          ).toEqual({ status: 'received' })
        }
        await tool(input, 'send_message', { text: 'Noted.' })
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.systemContext).toContain(habitLine)
        await tool(input, 'send_message', { text: 'Applied.' })
        yield { type: 'turn_complete' }
      },
      async function* (input) {
        expect(input.systemContext).not.toContain(habitLine)
        await tool(input, 'send_message', { text: 'Withdrawn.' })
        yield { type: 'turn_complete' }
      }
    )
    await send('I always prefer small commits for releases.', 'Noted.')
    const choose = async (visibility: string) => {
      const view = await request('/api/owner/profile')
      expect(view.habits).toMatchObject([{ habit: 'small_commits', observations: 1 }])
      await request('/api/owner/profile/visibility', 'POST', {
        operationId: visibility,
        revision: view.revision,
        sharingVersion: view.sharingVersion,
        subject: 'habit:small_commits',
        visibility
      })
    }
    await choose('lead')
    await send('Start review.', 'Applied.')
    await choose('woo')
    await send('Review again.', 'Withdrawn.')
    expect(run).toHaveBeenCalledTimes(3)
  })
}, 20000)
