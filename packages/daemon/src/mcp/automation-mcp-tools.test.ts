import type { Automation } from '@cowoo/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AutomationStore } from '../automations/automation-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AUTOMATION_MCP_TOOLS, executeAutomationMcpTool } from './automation-mcp-tools.js'

const createArgs = {
  name: 'Check review progress',
  prompt: 'Summarize new review comments.',
  schedule: '@hourly',
  agent_id: 'agent-a'
}

let db: CowooDatabase
let store: AutomationStore
const onAutomationUpdated = vi.fn()
const onAutomationDeleted = vi.fn()

function call(tool: string, args: object, threadId = 'current') {
  return executeAutomationMcpTool(
    { automationStore: store, onAutomationUpdated, onAutomationDeleted },
    { projectId: 'project', threadId },
    tool,
    args
  )
}

function value<T = Automation>(result: ReturnType<typeof call>): T {
  expect(result.isError, result.content[0].text).toBeUndefined()
  return JSON.parse(result.content[0].text) as T
}

function expectRejected(action: () => ReturnType<typeof call>, message: string) {
  const before = store.list()
  onAutomationUpdated.mockClear()
  onAutomationDeleted.mockClear()
  const result = action()
  expect(result).toMatchObject({ isError: true })
  expect(result.content[0].text).toContain(message)
  expect(store.list()).toEqual(before)
  expect(onAutomationUpdated).not.toHaveBeenCalled()
  expect(onAutomationDeleted).not.toHaveBeenCalled()
}

function createFixed(threadId = 'target', enabled = true) {
  return value(
    call('create_automation', {
      ...createArgs,
      run_context: 'fixed_thread',
      thread_id: threadId,
      enabled
    })
  )
}

beforeEach(() => {
  db = new CowooDatabase(':memory:')
  db.db.exec(`
    INSERT INTO projects (id, name, repos_json, created_at, updated_at)
    VALUES ('project', 'Project', '[]', 1, 1), ('other', 'Other', '[]', 1, 1);
    INSERT INTO agents (id, scope, project_id, name, engine, transport, created_at, updated_at)
    VALUES ('agent-a', 'project', 'project', 'Agent A', 'codex', 'codex-app-server', 1, 1),
           ('agent-b', 'project', 'project', 'Agent B', 'codex', 'codex-app-server', 1, 1);
    INSERT INTO threads (id, project_id, title, status, hidden, direct_agent_id, created_at, updated_at)
    VALUES ('current', 'project', 'Current', 'idle', 0, NULL, 1, 1),
           ('target', 'project', 'Target', 'idle', 0, NULL, 1, 1),
           ('archived', 'project', 'Archived', 'archived', 0, NULL, 1, 1),
           ('hidden', 'project', 'Hidden', 'idle', 1, NULL, 1, 1),
           ('foreign', 'other', 'Foreign', 'idle', 1, NULL, 1, 1),
           ('direct-a', 'project', 'Agent A', 'idle', 0, 'agent-a', 1, 1);
  `)
  store = new AutomationStore(db.db, new ProjectRepository(db.db, resolveCowooPaths()))
  onAutomationUpdated.mockClear()
  onAutomationDeleted.mockClear()
})

afterEach(() => db.close())

it('advertises optional snake_case binding fields and lists the response fields', () => {
  for (const name of ['create_automation', 'update_automation']) {
    const tool = AUTOMATION_MCP_TOOLS.find((definition) => definition.name === name)!
    expect(tool.inputSchema).toMatchObject({
      additionalProperties: false,
      properties: {
        run_context: { enum: ['new_thread', 'fixed_thread'] },
        thread_id: { anyOf: [{ type: 'string' }, { type: 'null' }] }
      }
    })
    expect(tool.inputSchema.required).not.toContain('run_context')
    expect(tool.inputSchema.required).not.toContain('thread_id')
  }
  const list = AUTOMATION_MCP_TOOLS.find((tool) => tool.name === 'list_automations')!
  expect(list.description).toContain('runContext')
  expect(list.description).toContain('threadId')
})

it('rejects undisclosed fields on all four tools', () => {
  const { id } = value(call('create_automation', createArgs))
  expectRejected(() => call('list_automations', { allProjects: true }), 'allProjects')
  expectRejected(
    () => call('create_automation', { ...createArgs, runContext: 'fixed_thread' }),
    'runContext'
  )
  expectRejected(() => call('update_automation', { id, threadId: 'target' }), 'threadId')
  expectRejected(() => call('delete_automation', { id, projectId: 'project' }), 'projectId')
})

describe('create_automation', () => {
  it.each([
    ['default context', {}, 'current', 'new_thread', null],
    ['null without a context', { thread_id: null }, 'current', 'new_thread', null],
    ['explicit new thread', { run_context: 'new_thread' }, 'current', 'new_thread', null],
    [
      'new thread with null',
      { run_context: 'new_thread', thread_id: null },
      'current',
      'new_thread',
      null
    ],
    ['current task', { run_context: 'fixed_thread' }, 'current', 'fixed_thread', 'current'],
    ['own direct chat', { run_context: 'fixed_thread' }, 'direct-a', 'fixed_thread', 'direct-a'],
    [
      'explicit task from a direct chat',
      { run_context: 'fixed_thread', thread_id: 'target' },
      'direct-a',
      'fixed_thread',
      'target'
    ]
  ])('creates an automation with %s', (_name, args, callerThreadId, runContext, threadId) => {
    const created = value(call('create_automation', { ...createArgs, ...args }, callerThreadId))
    expect(created).toMatchObject({ runContext, threadId, createdBy: 'agent' })
    expect(store.get(created.id)).toEqual(created)
    expect(onAutomationUpdated).toHaveBeenCalledExactlyOnceWith(created)
  })

  it.each([
    [
      'new thread with a target',
      { run_context: 'new_thread', thread_id: 'target' },
      'cannot be set'
    ],
    ['target without a context', { thread_id: 'target' }, 'Specify run_context'],
    ['fixed thread with null', { run_context: 'fixed_thread', thread_id: null }, 'cannot be null'],
    ['empty thread id', { run_context: 'fixed_thread', thread_id: '' }, 'thread_id'],
    ['blank thread id', { run_context: 'fixed_thread', thread_id: '   ' }, 'thread_id'],
    [
      'unknown target',
      { run_context: 'fixed_thread', thread_id: 'missing' },
      'active thread in this project'
    ],
    [
      'foreign target',
      { run_context: 'fixed_thread', thread_id: 'foreign' },
      'active thread in this project'
    ],
    ['archived target', { run_context: 'fixed_thread', thread_id: 'archived' }, 'archived'],
    [
      'hidden target',
      { run_context: 'fixed_thread', thread_id: 'hidden' },
      'Specify a visible task thread'
    ]
  ])('rejects %s', (_name, args, message) => {
    expectRejected(() => call('create_automation', { ...createArgs, ...args }), message)
  })

  it('rejects an implicit hidden target and another agent’s direct chat', () => {
    const args = { ...createArgs, run_context: 'fixed_thread' }
    expectRejected(() => call('create_automation', args, 'hidden'), 'Specify a visible task thread')
    expectRejected(
      () => call('create_automation', { ...args, agent_id: 'agent-b' }, 'direct-a'),
      "A fixed thread must be a task thread or this agent's direct chat."
    )
  })
})

describe('update_automation', () => {
  it.each([
    ['fixed', { schedule: '@daily' }, 'fixed_thread', 'target'],
    ['fixed', { run_context: 'new_thread' }, 'new_thread', null],
    ['fixed', { run_context: 'new_thread', thread_id: null }, 'new_thread', null],
    ['fixed', { run_context: 'fixed_thread' }, 'fixed_thread', 'target'],
    ['fixed', { thread_id: 'current' }, 'fixed_thread', 'current'],
    ['new', { run_context: 'fixed_thread', thread_id: 'target' }, 'fixed_thread', 'target'],
    ['new', { run_context: 'fixed_thread' }, 'fixed_thread', 'current'],
    ['new', { thread_id: null }, 'new_thread', null]
  ])('updates a %s automation with %j', (context, patch, runContext, threadId) => {
    const existing =
      context === 'fixed' ? createFixed() : value(call('create_automation', createArgs))
    onAutomationUpdated.mockClear()
    const updated = value(call('update_automation', { id: existing.id, ...patch }))
    expect(updated).toMatchObject({ runContext, threadId })
    expect(store.get(existing.id)).toEqual(updated)
    expect(onAutomationUpdated).toHaveBeenCalledExactlyOnceWith(updated)
  })

  it.each([
    ['fixed', { run_context: 'new_thread', thread_id: 'current' }, 'cannot be set'],
    ['fixed', { run_context: 'fixed_thread', thread_id: null }, 'cannot be null'],
    ['fixed', { run_context: 'fixed_thread', thread_id: '' }, 'thread_id'],
    ['fixed', { thread_id: '  ' }, 'thread_id'],
    ['fixed', { thread_id: null }, 'cannot be null'],
    ['fixed', { thread_id: 'missing' }, 'active thread in this project'],
    ['fixed', { thread_id: 'foreign' }, 'active thread in this project'],
    ['fixed', { thread_id: 'archived' }, 'archived'],
    ['fixed', { thread_id: 'hidden' }, 'Specify a visible task thread'],
    ['new', { thread_id: 'target' }, 'Specify run_context']
  ])('rejects an update to a %s automation with %j', (context, patch, message) => {
    const existing =
      context === 'fixed' ? createFixed() : value(call('create_automation', createArgs))
    expectRejected(() => call('update_automation', { id: existing.id, ...patch }), message)
  })

  it.each([true, false])('revalidates direct chat ownership when enabled is %s', (enabled) => {
    const { id } = createFixed('direct-a', enabled)
    expectRejected(
      () => call('update_automation', { id, agent_id: 'agent-b' }),
      "A fixed thread must be a task thread or this agent's direct chat."
    )
    expect(
      value(call('update_automation', { id, agent_id: 'agent-b', thread_id: 'target' }))
    ).toMatchObject({ agentId: 'agent-b', threadId: 'target' })
  })

  it('rejects reaffirming an archived binding and can rebind and re-enable it together', () => {
    const { id } = createFixed('target', false)
    db.db.exec("UPDATE threads SET status = 'archived' WHERE id = 'target'")
    expectRejected(() => call('update_automation', { id, run_context: 'fixed_thread' }), 'archived')
    expect(
      value(call('update_automation', { id, thread_id: 'current', enabled: true }))
    ).toMatchObject({ enabled: true, runContext: 'fixed_thread', threadId: 'current' })
  })

  it('falls back to the caller after deletion clears a fixed binding', () => {
    const { id } = createFixed('target', false)
    db.db.exec("DELETE FROM threads WHERE id = 'target'")
    expect(store.get(id)?.threadId).toBeNull()
    expect(value(call('update_automation', { id, run_context: 'fixed_thread' }))).toMatchObject({
      runContext: 'fixed_thread',
      threadId: 'current'
    })
  })

  it('preserves an unset legacy context until the caller selects a context', () => {
    const { id } = value(call('create_automation', { ...createArgs, enabled: false }))
    db.db.prepare('UPDATE automations SET run_context = NULL WHERE id = ?').run(id)
    expectRejected(
      () => call('update_automation', { id, thread_id: 'target' }),
      'Specify run_context'
    )
    expect(value(call('update_automation', { id, thread_id: null }))).toMatchObject({
      runContext: null,
      threadId: null
    })
    expect(value(call('update_automation', { id, run_context: 'fixed_thread' }))).toMatchObject({
      runContext: 'fixed_thread',
      threadId: 'current'
    })
  })

  it('checks project ownership before validating or resolving a patch', () => {
    const { id } = createFixed()
    db.db.prepare("UPDATE automations SET project_id = 'other' WHERE id = ?").run(id)
    for (const patch of [{ thread_id: '' }, { run_context: 'new_thread', thread_id: 'current' }]) {
      expectRejected(
        () => call('update_automation', { id, ...patch }),
        `Automation not found: ${id}`
      )
    }
  })
})

it('lists each automation with the same binding fields returned by create and update', () => {
  const fixed = createFixed()
  const standalone = value(call('create_automation', createArgs))
  const detached = value(call('update_automation', { id: fixed.id, run_context: 'new_thread' }))
  db.db.prepare("UPDATE automations SET project_id = 'other' WHERE id = ?").run(detached.id)
  const replacement = createFixed()
  const { automations } = value<{ automations: Automation[] }>(call('list_automations', {}))
  expect(automations).toHaveLength(2)
  expect(automations).toEqual(expect.arrayContaining([standalone, replacement]))
  const all = value<{ automations: Automation[] }>(call('list_automations', { all_projects: true }))
  expect(all.automations).toHaveLength(3)
  expect(all.automations).toContainEqual({ ...detached, projectId: 'other' })
})
