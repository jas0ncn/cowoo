import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CreateAgentInputSchema, type Agent } from '@cowoo/shared'
import {
  insertMessageRow,
  createStreamingAgentMessage,
  createUserMessage
} from '../../chat/messages/thread-message-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { saveAgentSessionHandle } from './agent-session-store.js'
import { buildHandoffHistory } from './agent-handoff-history.js'
import {
  loadAgentHandoffByRef,
  loadAgentHandoffsForThreadAgent,
  prepareEngineSwitchHandoff,
  upsertRuntimeSnapshot
} from './agent-session-handoff.js'
import {
  composeHandoffPrompt,
  confirmEngineSwitch,
  confirmModelSwitch,
  describeAgentTurnModel
} from './agent-switch-notice.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-handoff-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const db = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(db.db, paths)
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
  const teammate = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'QA',
      engine: 'codex'
    })
  )
  const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
  return { root, paths, db, repository, project, agent, teammate, thread }
}

function publication(
  threadId: string,
  agentId: string,
  content: string,
  time: number
): ReturnType<typeof createStreamingAgentMessage> {
  return {
    ...createStreamingAgentMessage(threadId, agentId, time),
    turnAnchor: false,
    status: 'done',
    content,
    completedAt: time
  }
}

describe('agent handoff history', () => {
  it('collects this agent requests, replies, quotes, and handoffs while excluding unrelated or pending messages', () => {
    const { db, thread, agent, teammate } = setup()
    try {
      const shared = createUserMessage(
        thread.id,
        teammate.id,
        'shared question for Lead',
        100,
        [],
        [],
        [teammate.id, agent.id]
      )
      insertMessageRow(db.db, shared)
      for (const steerStatus of ['pending', 'uncertain', 'cancelled'] as const) {
        insertMessageRow(db.db, {
          ...createUserMessage(thread.id, agent.id, 'undelivered correction', 105),
          steerStatus
        })
      }
      insertMessageRow(db.db, createUserMessage(thread.id, teammate.id, 'qa only question', 110))
      insertMessageRow(db.db, publication(thread.id, teammate.id, 'qa private reply', 115))
      insertMessageRow(db.db, publication(thread.id, agent.id, 'Lead reply one', 120))
      const quoteSource = publication(thread.id, teammate.id, 'quoted original', 125)
      insertMessageRow(db.db, quoteSource)
      const correction = createUserMessage(
        thread.id,
        agent.id,
        'use option B',
        130,
        [],
        [],
        [agent.id]
      )
      correction.quote = {
        scope: 'message',
        sourceMessageId: quoteSource.id,
        parts: [{ messageId: quoteSource.id, text: quoteSource.content }]
      }
      insertMessageRow(db.db, correction)
      const pending = publication(thread.id, agent.id, 'unfinished reply', 135)
      pending.turnPending = true
      insertMessageRow(db.db, pending)
      insertMessageRow(db.db, {
        ...createStreamingAgentMessage(thread.id, agent.id, 136),
        senderType: 'system',
        senderAgentId: null,
        content: 'system should not appear',
        status: 'done',
        completedAt: 136
      })
      const trigger = createUserMessage(thread.id, agent.id, 'continue', 140, [], [], [agent.id])
      insertMessageRow(db.db, trigger)
      insertMessageRow(db.db, publication(thread.id, agent.id, 'after cutoff', 150))

      const history = buildHandoffHistory(db.db, {
        threadId: thread.id,
        agentId: agent.id,
        triggerMessageId: trigger.id
      })
      expect(history).not.toBeNull()
      expect(history!.text).not.toContain('undelivered correction')
      expect(history!.text).toContain('shared question for Lead')
      expect(history!.text).toContain('Lead reply one')
      expect(history!.text).toContain('use option B')
      expect(history!.text).toContain('quoted original')
      expect(history!.text).not.toContain('qa only question')
      expect(history!.text).not.toContain('qa private reply')
      expect(history!.text).not.toContain('unfinished reply')
      expect(history!.text).not.toContain('system should not appear')
      expect(history!.text).not.toContain('after cutoff')
      expect(history!.text).not.toContain('"continue"')
      expect(history!.truncated).toBe(false)
    } finally {
      db.close()
    }
  })

  it('keeps the newest exchanges and truncates within the history budget', () => {
    const { db, thread, agent } = setup()
    try {
      for (let index = 0; index < 18; index++) {
        const time = 100 + index * 10
        insertMessageRow(
          db.db,
          createUserMessage(thread.id, agent.id, `question ${index} ${'x'.repeat(3000)}`, time)
        )
        insertMessageRow(
          db.db,
          publication(thread.id, agent.id, `answer ${index} ${'y'.repeat(3000)}`, time + 1)
        )
      }
      const trigger = createUserMessage(thread.id, agent.id, 'continue now', 900)
      insertMessageRow(db.db, trigger)
      const history = buildHandoffHistory(db.db, {
        threadId: thread.id,
        agentId: agent.id,
        triggerMessageId: trigger.id
      })
      expect(history).not.toBeNull()
      expect(history!.truncated).toBe(true)
      expect(history!.text.length).toBeLessThanOrEqual(32_768)
      expect(history!.text).toContain('question 17')
      expect(history!.text).toContain('answer 17')
      expect(history!.text).not.toContain('question 0')
      expect(history!.text).toContain('cowoo thread messages')
    } finally {
      db.close()
    }
  })
})

function handoffInput(threadId: string, agent: Agent, turnId: string) {
  return {
    threadId,
    agent,
    turnId,
    previous: {
      engine: 'claude' as const,
      transport: 'claude-sdk' as const,
      nativeSessionId: 'old-session'
    },
    selectedModel: { id: 'gpt-5', label: 'GPT-5' },
    history: { text: 'old context', truncated: false, includedMessages: 1, cutoffMessageId: turnId }
  }
}

describe('engine and model switch notices', () => {
  it('confirms an engine switch once, preserves the legacy reference, and announces model change when known', () => {
    const { db, project, thread, agent } = setup()
    try {
      const anchor = createStreamingAgentMessage(thread.id, agent.id, 100)
      insertMessageRow(db.db, anchor)
      saveAgentSessionHandle(db.db, thread.id, agent, 'old-session')
      upsertRuntimeSnapshot(db.db, {
        threadId: thread.id,
        agentId: agent.id,
        engine: 'claude',
        model: { id: 'claude-sonnet', label: 'Sonnet' }
      })
      const nextAgent = {
        ...agent,
        engine: 'codex' as const,
        transport: 'codex-app-server' as const
      }
      const handoff = prepareEngineSwitchHandoff(db.db, {
        ...handoffInput(thread.id, nextAgent, anchor.id),
        projectId: project.id
      })
      const saved = loadAgentHandoffByRef(db.db, handoff.refToken)
      expect(saved?.previousNativeSessionId).toBe('old-session')

      const notice = confirmEngineSwitch({
        db: db.db,
        handoff,
        agent: nextAgent,
        nativeSessionId: 'new-session',
        createdAt: 101
      })
      expect(notice?.senderType).toBe('system')
      expect(notice?.agentSwitchNotice?.modelChanged).toBe(false)
      const combined = confirmModelSwitch({
        db: db.db,
        threadId: thread.id,
        agent: nextAgent,
        turnId: anchor.id,
        handoff,
        model: { id: 'gpt-5', label: 'GPT-5' }
      })
      expect(combined?.id).toBe(notice?.id)
      expect(combined?.agentSwitchNotice).toMatchObject({
        agentName: 'Lead',
        engineChanged: true,
        modelChanged: true,
        previousEngine: 'claude',
        previousEngineName: 'Claude Code',
        nextEngine: 'codex',
        nextEngineName: 'Codex',
        previousModel: 'claude-sonnet',
        previousModelName: 'Sonnet',
        nextModel: 'gpt-5',
        nextModelName: 'GPT-5',
        turnId: anchor.id
      })
      expect(
        confirmEngineSwitch({
          db: db.db,
          handoff,
          agent: nextAgent,
          nativeSessionId: 'new-session',
          createdAt: 102
        })
      ).toBeNull()
      const session = db.db
        .prepare(
          'SELECT engine, native_session_id FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ?'
        )
        .get(thread.id, agent.id) as { engine: string; native_session_id: string }
      expect(session).toEqual({ engine: 'codex', native_session_id: 'new-session' })
      expect(loadAgentHandoffsForThreadAgent(db.db, thread.id, agent.id)).toHaveLength(1)
      expect(composeHandoffPrompt(null, [saved!], 'carry on')).toContain(
        `handoff:${saved!.refToken}`
      )
    } finally {
      db.close()
    }
  })

  it('shows only the engine change when the previous model baseline is unknown', () => {
    const { db, project, thread, agent } = setup()
    try {
      const anchor = createStreamingAgentMessage(thread.id, agent.id, 100)
      insertMessageRow(db.db, anchor)
      saveAgentSessionHandle(db.db, thread.id, agent, 'old-session')
      const nextAgent = {
        ...agent,
        engine: 'codex' as const,
        transport: 'codex-app-server' as const
      }
      const handoff = prepareEngineSwitchHandoff(db.db, {
        ...handoffInput(thread.id, nextAgent, anchor.id),
        projectId: project.id
      })
      const notice = confirmEngineSwitch({
        db: db.db,
        handoff,
        agent: nextAgent,
        nativeSessionId: 'new-session',
        createdAt: 101
      })
      expect(notice?.agentSwitchNotice?.engineChanged).toBe(true)
      expect(notice?.agentSwitchNotice?.modelChanged).toBe(false)
      expect(notice?.agentSwitchNotice?.nextModel).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('compares explicit model selection separately from the default model route', () => {
    const { paths, db } = setup()
    try {
      expect(describeAgentTurnModel(paths, 'claude', null)).toEqual({ id: null, label: null })
      expect(describeAgentTurnModel(paths, 'claude', 'model-x')).toEqual({
        id: 'model-x',
        label: 'model-x'
      })
    } finally {
      db.close()
    }
  })

  it('establishes a model baseline on the first run and creates a model-only notice on later change', () => {
    const { db, thread, agent } = setup()
    try {
      const baseline = confirmModelSwitch({
        db: db.db,
        threadId: thread.id,
        agent,
        turnId: 'turn-1',
        model: { id: 'sonnet', label: 'Sonnet' },
        createdAt: 100
      })
      expect(baseline).toBeNull()

      const notice = confirmModelSwitch({
        db: db.db,
        threadId: thread.id,
        agent,
        turnId: 'turn-2',
        model: { id: 'opus', label: 'Opus' },
        createdAt: 110
      })
      expect(notice?.agentSwitchNotice).toMatchObject({
        engineChanged: false,
        modelChanged: true,
        previousModel: 'sonnet',
        previousModelName: 'Sonnet',
        nextModel: 'opus',
        nextModelName: 'Opus'
      })
      expect(
        confirmModelSwitch({
          db: db.db,
          threadId: thread.id,
          agent,
          turnId: 'turn-2',
          model: { id: 'opus', label: 'Opus' },
          createdAt: 111
        })
      ).toBeNull()
    } finally {
      db.close()
    }
  })
})
