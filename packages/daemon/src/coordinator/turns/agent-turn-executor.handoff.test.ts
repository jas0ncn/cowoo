import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CreateAgentInputSchema,
  type Agent,
  type DaemonWsEvent,
  type TransportKind,
  type UnifiedAgentEvent
} from '@cowoo/shared'
import type { AgentEngineAdapter, AgentTurnInput } from '@cowoo/agent-engine'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../../chat/messages/thread-message-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { ActiveAgentTurns } from './active-agent-turns.js'
import { runStreamingAgentTurn } from './agent-turn-executor.js'
import { saveAgentSessionHandle } from './agent-session-store.js'
import { upsertRuntimeSnapshot } from './agent-session-handoff.js'
import { PendingInteractionRegistry } from './pending-interaction-registry.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-turn-handoff-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const db = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(db.db, paths)
  const memoryStore = new AgentMemoryStore(paths)
  const project = repository.createProject({
    name: 'Demo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const agent = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'Lead',
      engine: 'claude'
    })
  )
  const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
  const events: DaemonWsEvent[] = []
  const deps: ThreadTurnRunnerDeps = {
    db: db.db,
    paths,
    repository,
    memoryStore,
    getDaemonUrl: () => 'http://127.0.0.1:4319',
    daemonToken: 'test-token',
    broadcast: (event) => events.push(event)
  }
  return { root, paths, db, repository, project, agent, thread, events, deps }
}

function fakeAdapter(
  events: readonly UnifiedAgentEvent[],
  onInput: (input: AgentTurnInput) => void,
  transport: TransportKind = 'codex-app-server'
): AgentEngineAdapter {
  return {
    transport,
    runTurn(input) {
      onInput(input)
      return (async function* () {
        for (const event of events) yield event
      })()
    },
    async respondInteraction() {}
  }
}

async function runTurn(
  harness: ReturnType<typeof setup>,
  agent: Agent,
  adapter: AgentEngineAdapter,
  prompt: string,
  createdAt: number
) {
  const user = createUserMessage(harness.thread.id, agent.id, prompt, createdAt)
  insertMessageRow(harness.db.db, user)
  const anchor = createStreamingAgentMessage(harness.thread.id, agent.id, createdAt + 1)
  insertMessageRow(harness.db.db, anchor)
  await runStreamingAgentTurn({
    deps: harness.deps,
    adapters: { [agent.transport]: adapter } as unknown as Record<
      TransportKind,
      AgentEngineAdapter
    >,
    activeTurns: new ActiveAgentTurns(),
    interactionRegistry: new PendingInteractionRegistry(),
    params: {
      project: harness.project,
      thread: harness.repository.getThreadById(harness.thread.id)!,
      teammates: [agent],
      agent,
      prompt,
      triggerMessageId: user.id,
      agentMessage: anchor
    },
    onReady: () => {},
    onRunning: () => {},
    onFinished: () => {}
  })
  return { user, anchor }
}

describe('runStreamingAgentTurn engine handoff', () => {
  it('injects Cowoo history and a legacy reference, then confirms one combined engine/model notice', async () => {
    const harness = setup()
    try {
      const { db, thread, agent, repository } = harness
      repository.updateAgentConfig(agent.id, { model: 'sonnet' })
      const oldAgent = repository.getAgentById(agent.id)!
      saveAgentSessionHandle(db.db, thread.id, oldAgent, 'old-session')
      upsertRuntimeSnapshot(db.db, {
        threadId: thread.id,
        agentId: agent.id,
        engine: 'claude',
        model: { id: 'claude-sonnet', label: 'Sonnet' }
      })
      insertMessageRow(
        db.db,
        createUserMessage(thread.id, agent.id, 'First plan: use option A', 100)
      )
      insertMessageRow(db.db, {
        ...createStreamingAgentMessage(thread.id, agent.id, 110),
        turnAnchor: false,
        status: 'done',
        content: 'Proposed plan A',
        completedAt: 110
      })
      insertMessageRow(
        db.db,
        createUserMessage(thread.id, agent.id, 'Correction: use option B', 120)
      )

      const nextAgent: Agent = {
        ...oldAgent,
        engine: 'codex',
        transport: 'codex-app-server',
        model: 'gpt-5'
      }
      let captured: AgentTurnInput | undefined
      const adapter = fakeAdapter(
        [
          { type: 'turn_model', model: 'gpt-5' },
          { type: 'session_init', nativeSessionId: 'new-session' },
          { type: 'message_delta', text: 'Continuing with option B' },
          { type: 'turn_complete', nativeTurnId: 'native-turn-1' }
        ],
        (input) => {
          captured = input
        }
      )
      const { anchor } = await runTurn(harness, nextAgent, adapter, 'Continue', 200)

      expect(captured?.resumeHandle).toBeUndefined()
      expect(captured?.prompt).toContain('First plan: use option A')
      expect(captured?.prompt).toContain('Correction: use option B')
      expect(captured?.prompt).toContain('Proposed plan A')
      expect(captured?.prompt).toContain('handoff:')
      expect(captured?.prompt).toContain('Current request:\nContinue')
      expect(captured?.prompt.match(/Current request:/g)).toHaveLength(1)

      const notices = harness.events.filter(
        (event): event is Extract<DaemonWsEvent, { kind: 'message_created' }> =>
          event.kind === 'message_created' && Boolean(event.message.agentSwitchNotice)
      )
      expect(notices).toHaveLength(1)
      expect(notices[0]!.message.agentSwitchNotice?.modelChanged).toBe(false)
      const updated = harness.events.find(
        (event) => event.kind === 'message_updated' && event.message.id === notices[0]!.message.id
      )
      expect(
        updated?.kind === 'message_updated' && updated.message.agentSwitchNotice
      ).toMatchObject({
        agentName: 'Lead',
        engineChanged: true,
        modelChanged: true,
        previousEngine: 'claude',
        nextEngine: 'codex',
        previousModel: 'claude-sonnet',
        nextModel: 'gpt-5',
        turnId: anchor.id
      })
      const messages = listThreadMessagesFromDb(db.db, thread.id)
      const persistedNotice = messages.find((message) => message.agentSwitchNotice)
      expect(persistedNotice?.agentSwitchNotice?.nextEngine).toBe('codex')
      const session = db.db
        .prepare(
          'SELECT engine, native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
        )
        .get(thread.id, agent.id) as { engine: string; native_session_id: string }
      expect(session).toEqual({ engine: 'codex', native_session_id: 'new-session' })
      const handoff = db.db
        .prepare(
          'SELECT status, history_injected, notice_message_id FROM agent_session_handoffs WHERE turn_id = ?'
        )
        .get(anchor.id) as {
        status: string
        history_injected: number
        notice_message_id: string | null
      }
      expect(handoff.status).toBe('completed')
      expect(handoff.history_injected).toBe(1)
      expect(handoff.notice_message_id).toBe(notices[0]!.message.id)

      // The next turn resumes the new engine session without re-injecting handoff history.
      const secondAgent = { ...nextAgent }
      let secondInput: AgentTurnInput | undefined
      const secondAdapter = fakeAdapter(
        [
          { type: 'session_init', nativeSessionId: 'new-session' },
          { type: 'message_delta', text: 'Next reply' },
          { type: 'turn_complete' }
        ],
        (input) => {
          secondInput = input
        }
      )
      await runTurn(harness, secondAgent, secondAdapter, 'Follow up', 300)
      expect(secondInput?.resumeHandle?.nativeSessionId).toBe('new-session')
      expect(secondInput?.prompt).not.toContain('First plan: use option A')
      expect(secondInput?.prompt).not.toContain('handoff:')
      expect(
        harness.events.filter(
          (event) => event.kind === 'message_created' && Boolean(event.message.agentSwitchNotice)
        )
      ).toHaveLength(1)
    } finally {
      harness.db.close()
    }
  })

  it('does not announce or replace the session when startup fails before session_init', async () => {
    const harness = setup()
    try {
      const { db, thread, agent } = harness
      saveAgentSessionHandle(db.db, thread.id, agent, 'old-session')
      const nextAgent: Agent = {
        ...agent,
        engine: 'codex',
        transport: 'codex-app-server',
        model: 'gpt-5'
      }
      const adapter = fakeAdapter(
        [{ type: 'error', message: 'startup failed', recoverable: false }],
        () => {}
      )
      const { anchor } = await runTurn(harness, nextAgent, adapter, 'Continue', 200)
      const session = db.db
        .prepare(
          'SELECT engine, native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
        )
        .get(thread.id, agent.id) as { engine: string; native_session_id: string }
      expect(session).toEqual({ engine: 'claude', native_session_id: 'old-session' })
      expect(
        harness.events.some(
          (event) => event.kind === 'message_created' && Boolean(event.message.agentSwitchNotice)
        )
      ).toBe(false)
      expect(
        db.db.prepare('SELECT status FROM messages WHERE id = ?').get(anchor.id) as {
          status: string
        }
      ).toEqual({ status: 'error' })
      expect(
        db.db
          .prepare('SELECT COUNT(*) AS count FROM agent_session_handoffs WHERE turn_id = ?')
          .get(anchor.id)
      ).toEqual({ count: 0 })
    } finally {
      harness.db.close()
    }
  })

  it('keeps the notice when the first turn fails after creating the new session, and resumes without re-injection', async () => {
    const harness = setup()
    try {
      const { db, thread, agent } = harness
      saveAgentSessionHandle(db.db, thread.id, agent, 'old-session')
      const nextAgent: Agent = {
        ...agent,
        engine: 'codex',
        transport: 'codex-app-server',
        model: 'gpt-5'
      }
      const failing = fakeAdapter(
        [
          { type: 'session_init', nativeSessionId: 'new-session' },
          { type: 'error', message: 'first turn failed', recoverable: false }
        ],
        () => {}
      )
      const { anchor } = await runTurn(harness, nextAgent, failing, 'Continue', 200)
      expect(
        db.db.prepare('SELECT status FROM agent_session_handoffs WHERE turn_id = ?').get(anchor.id)
      ).toEqual({ status: 'confirmed' })
      expect(
        harness.events.filter(
          (event) => event.kind === 'message_created' && Boolean(event.message.agentSwitchNotice)
        )
      ).toHaveLength(1)

      let nextInput: AgentTurnInput | undefined
      const following = fakeAdapter(
        [
          { type: 'session_init', nativeSessionId: 'new-session' },
          { type: 'message_delta', text: 'Recovered' },
          { type: 'turn_complete' }
        ],
        (input) => {
          nextInput = input
        }
      )
      await runTurn(harness, nextAgent, following, 'Try again', 300)
      expect(nextInput?.resumeHandle?.nativeSessionId).toBe('new-session')
      expect(nextInput?.prompt).not.toContain('Current request:')
    } finally {
      harness.db.close()
    }
  })
})

describe('runStreamingAgentTurn model-only switch', () => {
  it('ignores startup metadata on rejection and unconfirmed ACP model choices', async () => {
    const harness = setup()
    const { db, thread, agent } = harness
    try {
      saveAgentSessionHandle(db.db, thread.id, agent, 'same-session')
      upsertRuntimeSnapshot(db.db, {
        threadId: thread.id,
        agentId: agent.id,
        engine: agent.engine,
        model: { id: 'old', label: 'Old' }
      })
      const next = { ...agent, model: 'new' }
      await runTurn(
        harness,
        next,
        fakeAdapter(
          [
            { type: 'turn_model', model: 'new' },
            { type: 'error', message: 'rejected', recoverable: false }
          ],
          () => {}
        ),
        'Try',
        200
      )
      await runTurn(
        harness,
        next,
        fakeAdapter(
          [
            { type: 'turn_model', model: null },
            { type: 'message_delta', text: 'Fallback' },
            { type: 'turn_complete' }
          ],
          () => {}
        ),
        'Try again',
        300
      )
      expect(listThreadMessagesFromDb(db.db, thread.id).some((m) => m.agentSwitchNotice)).toBe(
        false
      )
      expect(
        db.db.prepare('SELECT model_id FROM thread_agent_runtime_snapshots').get()?.model_id
      ).toBe('old')
    } finally {
      db.close()
    }
  })

  it('announces a model switch inside the same engine session without replacing the session', async () => {
    const harness = setup()
    try {
      const { db, thread, agent, repository } = harness
      repository.updateAgentConfig(agent.id, { engine: 'codex', model: 'gpt-4o' })
      const switched = repository.getAgentById(agent.id)!
      await runTurn(
        harness,
        switched,
        fakeAdapter(
          [{ type: 'session_init', nativeSessionId: 'same-session' }, { type: 'turn_complete' }],
          () => {}
        ),
        'Start',
        100
      )
      upsertRuntimeSnapshot(db.db, {
        threadId: thread.id,
        agentId: agent.id,
        engine: 'codex',
        model: { id: 'gpt-4o', label: 'GPT-4o' }
      })
      const nextAgent: Agent = { ...switched, model: 'gpt-5' }
      let captured: AgentTurnInput | undefined
      const adapter = fakeAdapter(
        [
          { type: 'turn_model', model: 'gpt-5' },
          { type: 'session_init', nativeSessionId: 'same-session' },
          { type: 'message_delta', text: 'Answering with the new model' },
          { type: 'turn_complete' }
        ],
        (input) => {
          captured = input
        }
      )
      const { anchor } = await runTurn(harness, nextAgent, adapter, 'Continue', 200)
      expect(captured?.resumeHandle?.nativeSessionId).toBe('same-session')
      expect(captured?.prompt).toBe('Continue')
      const notices = harness.events.filter(
        (event): event is Extract<DaemonWsEvent, { kind: 'message_created' }> =>
          event.kind === 'message_created' && Boolean(event.message.agentSwitchNotice)
      )
      expect(notices).toHaveLength(1)
      expect(notices[0]!.message.agentSwitchNotice).toMatchObject({
        engineChanged: false,
        modelChanged: true,
        previousModel: 'gpt-4o',
        nextModel: 'gpt-5',
        turnId: anchor.id
      })
      const session = db.db
        .prepare(
          'SELECT engine, native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
        )
        .get(thread.id, agent.id) as { engine: string; native_session_id: string }
      expect(session).toEqual({ engine: 'codex', native_session_id: 'same-session' })
    } finally {
      harness.db.close()
    }
  })
})
