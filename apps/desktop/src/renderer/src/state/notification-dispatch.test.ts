import type {
  Agent,
  Automation,
  AutomationRun,
  DaemonWsEvent,
  HandoffEvent,
  Message,
  PendingInteraction,
  Project,
  Thread
} from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const t = ((key: string, fallback?: string, options?: Record<string, unknown>) => {
  const template = typeof fallback === 'string' ? fallback : key
  return template.replace(/{{(\w+)}}/g, (_, name) => String(options?.[name] ?? ''))
}) as unknown as TFunction

const project = { id: 'project-1', name: 'Shop' } as Project
const agent = { id: 'agent-1', name: 'Reviewer' } as Agent
const thread = { id: 'thread-1', projectId: 'project-1', title: 'Login flow' } as Thread

type DispatchModule = typeof import('./notification-dispatch')
type WorkspaceModule = typeof import('./workspace-store')
type AutomationsModule = typeof import('./automations-store')

let buildNotificationCandidate: DispatchModule['buildNotificationCandidate']
let useWorkspaceStore: WorkspaceModule['useWorkspaceStore']
let useAutomationsStore: AutomationsModule['useAutomationsStore']

beforeAll(async () => {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined
  })
  ;({ buildNotificationCandidate } = await import('./notification-dispatch'))
  ;({ useWorkspaceStore } = await import('./workspace-store'))
  ;({ useAutomationsStore } = await import('./automations-store'))
})

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: 'msg-1',
    threadId: 'thread-1',
    senderType: 'agent',
    senderAgentId: 'agent-1',
    targetAgentId: null,
    content: '',
    steps: [],
    status: 'done',
    usage: null,
    createdAt: 1,
    completedAt: 2,
    ...overrides
  }
}

beforeEach(() => {
  useWorkspaceStore.setState({
    projects: [project],
    agentsByProject: { 'project-1': [agent] },
    threadsByProject: { 'project-1': [thread] }
  })
  useAutomationsStore.setState({ automations: [], runsByAutomation: {} })
})

describe('buildNotificationCandidate', () => {
  it('keeps quiet patrol updates out of the system notification queue', () => {
    expect(
      buildNotificationCandidate(
        { kind: 'message_updated', message: makeMessage({}), quiet: true },
        t
      )
    ).toBeNull()
  })

  it('uses the thread title and the reply detail for a finished turn', () => {
    const event: DaemonWsEvent = {
      kind: 'message_updated',
      message: makeMessage({ content: 'All tests pass.' })
    }
    const candidate = buildNotificationCandidate(event, t)

    expect(candidate).not.toBeNull()
    expect(candidate!.type).toBe('turn_completed')
    expect(candidate!.projectId).toBe('project-1')
    expect(candidate!.coalesceThreadId).toBe('thread-1')
    expect(candidate!.dedupeKey).toBe('turn_completed:thread-1:msg-1')
    expect(candidate!.title).toBe('Login flow')
    expect(candidate!.body).toBe('All tests pass.')
  })

  it('truncates long detail text in the body', () => {
    const event: DaemonWsEvent = {
      kind: 'message_updated',
      message: makeMessage({ content: 'x'.repeat(400) })
    }
    const body = buildNotificationCandidate(event, t)!.body
    expect(body.length).toBe(180)
    expect(body.endsWith('…')).toBe(true)
  })

  it('maps an errored agent turn to a failure notification', () => {
    const event: DaemonWsEvent = {
      kind: 'message_updated',
      message: makeMessage({ status: 'error', completedAt: null })
    }
    expect(buildNotificationCandidate(event, t)?.type).toBe('turn_failed')
    expect(buildNotificationCandidate(event, t)?.coalesceThreadId).toBeNull()
  })

  it('ignores a user message and a running turn', () => {
    expect(
      buildNotificationCandidate(
        { kind: 'message_updated', message: makeMessage({ senderType: 'user' }) },
        t
      )
    ).toBeNull()
    expect(
      buildNotificationCandidate(
        {
          kind: 'message_updated',
          message: makeMessage({ status: 'streaming', completedAt: null })
        },
        t
      )
    ).toBeNull()
  })

  it('maps approval and question interactions', () => {
    const approval: PendingInteraction = {
      kind: 'approval',
      requestId: 'req-1',
      threadId: 'thread-1',
      messageId: 'msg-1',
      agentId: 'agent-1',
      createdAt: 1,
      title: 'Run command',
      action: 'Bash',
      options: [{ id: 'a', label: 'Allow', kind: 'allow_once' }]
    }
    expect(
      buildNotificationCandidate({ kind: 'interaction_requested', interaction: approval }, t)?.type
    ).toBe('approval_required')

    const question = {
      kind: 'ask_user',
      requestId: 'req-2',
      threadId: 'thread-1',
      messageId: 'msg-1',
      agentId: 'agent-1',
      createdAt: 1,
      questions: [
        {
          id: 'q1',
          header: 'H',
          question: 'Q?',
          options: [],
          multiSelect: false,
          allowOther: true,
          isSecret: false
        }
      ]
    } as PendingInteraction
    expect(
      buildNotificationCandidate({ kind: 'interaction_requested', interaction: question }, t)?.type
    ).toBe('question_asked')
  })

  it('only notifies handoffs when the guard is tripped', () => {
    const handoff = {
      id: 'handoff-1',
      threadId: 'thread-1',
      sourceMessageId: 'msg-1',
      fromAgentId: 'agent-1',
      toAgentId: 'agent-2',
      pairKey: 'agent-1:agent-2',
      title: 'Brief',
      content: 'body',
      refs: [],
      status: 'pending_confirm',
      createdAt: 1
    } as HandoffEvent

    expect(buildNotificationCandidate({ kind: 'handoff_updated', handoff }, t)).toBeNull()
    expect(
      buildNotificationCandidate({ kind: 'handoff_updated', handoff, guardReason: '1m' }, t)?.type
    ).toBe('handoff_confirmation')
  })

  it('only notifies a terminal automation run', () => {
    const automation = { id: 'auto-1', name: 'Nightly', projectId: 'project-1' } as Automation
    useAutomationsStore.setState({ automations: [automation], runsByAutomation: {} })
    const run: AutomationRun = {
      id: 'run-1',
      automationId: 'auto-1',
      status: 'running',
      output: '',
      errorMessage: null,
      threadId: 'thread-1',
      startedAt: 1,
      completedAt: null
    }

    expect(buildNotificationCandidate({ kind: 'automation_run_updated', run }, t)).toBeNull()
    const done = buildNotificationCandidate(
      { kind: 'automation_run_updated', run: { ...run, status: 'done', completedAt: 2 } },
      t
    )
    expect(done?.type).toBe('automation_finished')
    expect(done?.automationId).toBe('auto-1')
    expect(done?.title).toContain('Nightly')
  })
})
