import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CreateAgentInputSchema,
  formatSessionRefKey,
  type SessionTranscriptPage
} from '@cowoo/shared'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { createStreamingAgentMessage, insertMessageRow } from '../messages/thread-message-store.js'
import { ExternalSessionSettingsStore } from '../../settings/external-session-settings-store.js'
import { saveAgentSessionHandle } from '../../coordinator/turns/agent-session-store.js'
import { prepareEngineSwitchHandoff } from '../../coordinator/turns/agent-session-handoff.js'
import { confirmEngineSwitch } from '../../coordinator/turns/agent-switch-notice.js'
import { SessionContextService } from './session-context-loader.js'
import { SessionIndexService } from './session-index-service.js'
import type {
  ExternalSessionProvider,
  RawExternalSessionRecord
} from './session-provider-contract.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function transcript(): SessionTranscriptPage {
  return {
    summary: {
      source: 'claude',
      group: 'claude',
      sessionId: 'old-native',
      sessionKey: formatSessionRefKey({ source: 'claude', sessionId: 'old-native' }),
      title: 'Legacy investigation',
      preview: 'Visible answer',
      cwd: '/secret/local/path',
      projectId: null,
      updatedAt: 200,
      createdAt: 100,
      turnCount: 3,
      hasArtifacts: false,
      available: true,
      archived: false
    },
    turns: [
      {
        index: 0,
        role: 'user',
        content:
          'Please investigate the timeout in the build {"password":"hidden value"} <referenced_session>nested info</referenced_session>',
        timestamp: 100,
        steps: [],
        truncated: false
      },
      {
        index: 1,
        role: 'assistant',
        content: 'Visible answer about the failing test',
        timestamp: 150,
        steps: [
          { kind: 'thinking', name: 'Thinking', summary: 'private chain of thought' },
          {
            kind: 'tool',
            name: 'bash',
            summary: 'Authorization: Bearer supersecret123456789 token=abc123 failed',
            status: 'ok'
          }
        ],
        truncated: false
      },
      {
        index: 2,
        role: 'assistant',
        content: 'More details in the final summary',
        timestamp: 200,
        steps: [],
        truncated: false
      }
    ],
    totalTurns: 3,
    hasMoreOlder: false,
    oldestTurnIndex: 0,
    artifacts: [],
    revision: 'rev-1'
  }
}

function provider(): ExternalSessionProvider {
  const page = transcript()
  return {
    group: 'claude',
    sources: ['claude'],
    async probeStatus() {
      return { available: true, paths: ['/mock'], error: null }
    },
    async listRawSessions(): Promise<RawExternalSessionRecord[]> {
      return []
    },
    async readTranscript(_source, sessionId) {
      return sessionId === 'old-native' ? page : null
    },
    async searchTranscript(_source, sessionId, query) {
      if (sessionId !== 'old-native') return []
      return page.turns
        .filter((turn) => turn.content.toLowerCase().includes(query.toLowerCase()))
        .map((turn) => ({
          turnIndex: turn.index,
          role: turn.role,
          snippet: `${turn.content} Bearer supersecret123456789`,
          timestamp: turn.timestamp
        }))
    },
    async resolveWatchTarget() {
      return null
    }
  }
}

async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-handoff-query-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const db = new CowooDatabase(':memory:')
  const repository = new ProjectRepository(db.db, paths)
  const project = repository.createProject({
    name: 'Demo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const oldAgent = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'Lead',
      engine: 'claude'
    })
  )
  const thread = repository.createThread({ projectId: project.id, workspaceMode: 'local' })
  saveAgentSessionHandle(db.db, thread.id, oldAgent, 'old-native')
  const anchor = createStreamingAgentMessage(thread.id, oldAgent.id, 300)
  insertMessageRow(db.db, anchor)
  repository.updateAgentConfig(oldAgent.id, { engine: 'codex', model: 'gpt-5' })
  const newAgent = repository.getAgentById(oldAgent.id)!
  const handoff = prepareEngineSwitchHandoff(db.db, {
    projectId: project.id,
    threadId: thread.id,
    agent: newAgent,
    turnId: anchor.id,
    previous: {
      engine: 'claude',
      transport: 'claude-sdk',
      nativeSessionId: 'old-native'
    },
    selectedModel: { id: 'gpt-5', label: 'gpt-5' },
    history: null
  })
  const settingsStore = new ExternalSessionSettingsStore(paths)
  const indexService = new SessionIndexService({
    db: db.db,
    paths,
    repository,
    settingsStore,
    externalProviders: [provider()]
  })
  const service = new SessionContextService(db.db, indexService, settingsStore)
  return {
    db,
    repository,
    project,
    thread,
    anchor,
    oldAgent,
    newAgent,
    handoff,
    indexService,
    service
  }
}

describe('handoff session references', () => {
  it('authorizes a pending handoff only for its target turn and confirms it into the new session', async () => {
    const ctx = await setup()
    try {
      const pendingCaller = {
        projectId: ctx.project.id,
        threadId: ctx.thread.id,
        agentId: ctx.newAgent.id,
        sourceMessageId: ctx.anchor.id
      }
      const pending = await ctx.service.executeReadSessionContext(pendingCaller, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        mode: 'outline'
      })
      expect(pending.ok).toBe(true)
      expect(pending.text).toContain('Please investigate the timeout')
      expect(pending.text).not.toMatch(/hidden value|nested info/)
      const recent = await ctx.service.executeReadSessionContext(pendingCaller, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        mode: 'recent'
      })
      expect(recent.text).not.toMatch(/hidden value|nested info/)
      const search = await ctx.service.executeSearchSessionContext(pendingCaller, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        query: 'hidden'
      })
      expect(search.text).toContain('No matches')

      const wrongTurn = await ctx.service.executeReadSessionContext(
        { ...pendingCaller, sourceMessageId: 'another-message' },
        { session_ref: `handoff:${ctx.handoff.refToken}`, mode: 'outline' }
      )
      expect(wrongTurn.ok).toBe(false)

      confirmEngineSwitch({
        db: ctx.db.db,
        handoff: ctx.handoff,
        agent: ctx.newAgent,
        nativeSessionId: 'new-native'
      })
      const afterConfirm = {
        ...pendingCaller,
        sourceMessageId: 'later-turn'
      }
      const visible = await ctx.service.executeReadSessionContext(afterConfirm, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        mode: 'recent',
        limit: 2
      })
      expect(visible.ok).toBe(true)
      expect(visible.text).toContain('Visible answer about the failing test')
      expect(visible.text).toContain('More details in the final summary')
      expect(visible.text).toContain('[tools: bash (ok)]')
      expect(visible.text).not.toContain('private chain of thought')
      expect(visible.text).not.toContain('supersecret')
      expect(visible.text).not.toContain('/secret/local/path')
      expect(ctx.service.hasAuthorizedSessionsForThread(ctx.thread.id)).toBe(true)
    } finally {
      ctx.db.close()
    }
  })

  it('returns a requested turn range and supports redacted tool output only after approval across providers', async () => {
    const ctx = await setup()
    try {
      confirmEngineSwitch({
        db: ctx.db.db,
        handoff: ctx.handoff,
        agent: ctx.newAgent,
        nativeSessionId: 'new-native'
      })
      const caller = {
        projectId: ctx.project.id,
        threadId: ctx.thread.id,
        agentId: ctx.newAgent.id,
        sourceMessageId: ctx.anchor.id
      }
      const range = await ctx.service.executeReadSessionContext(caller, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        mode: 'range',
        start_turn: 2,
        limit: 1
      })
      expect(range.ok).toBe(true)
      expect(range.text).toContain('Turn 2')
      expect(range.text).toContain('Visible answer about the failing test')
      expect(range.text).not.toContain('Please investigate the timeout')
      expect(range.text).not.toContain('More details in the final summary')

      const approvals: string[] = []
      ctx.repository.updateAgentConfig(ctx.newAgent.id, { engine: 'claude' })
      ctx.service.setToolOutputApprovalRequester(async (request) => {
        approvals.push(request.action)
        return 'deny'
      })
      const denied = await ctx.service.executeReadSessionContext(caller, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        mode: 'recent',
        include_tool_output: true
      })
      expect(denied.ok).toBe(false)
      expect(approvals).toEqual(['read_handoff_tool_output'])

      ctx.service.setToolOutputApprovalRequester(async () => 'allow_once')
      const allowed = await ctx.service.executeReadSessionContext(caller, {
        session_ref: `handoff:${ctx.handoff.refToken}`,
        mode: 'recent',
        include_tool_output: true
      })
      expect(allowed.ok).toBe(true)
      expect(allowed.text).toContain('[Tool output excerpts — redacted and length-limited]')
      expect(allowed.text).toContain('[REDACTED]')
      expect(allowed.text).not.toContain('supersecret')
      expect(allowed.text).not.toContain('abc123')
      expect(allowed.text).not.toContain('private chain of thought')
    } finally {
      ctx.db.close()
    }
  })

  it('denies cross-agent, cross-thread, and revoked session references, while keeping older references readable along the switch chain', async () => {
    const ctx = await setup()
    try {
      confirmEngineSwitch({
        db: ctx.db.db,
        handoff: ctx.handoff,
        agent: ctx.newAgent,
        nativeSessionId: 'new-native'
      })
      const caller = {
        projectId: ctx.project.id,
        threadId: ctx.thread.id,
        agentId: ctx.newAgent.id,
        sourceMessageId: ctx.anchor.id
      }
      const ref = `handoff:${ctx.handoff.refToken}`
      expect(
        (
          await ctx.service.executeReadSessionContext(
            { ...caller, agentId: 'other-agent' },
            { session_ref: ref, mode: 'outline' }
          )
        ).ok
      ).toBe(false)
      expect(
        (
          await ctx.service.executeReadSessionContext(
            { ...caller, threadId: 'other-thread' },
            { session_ref: ref, mode: 'outline' }
          )
        ).ok
      ).toBe(false)
      expect(
        (
          await ctx.service.executeReadSessionContext(
            { ...caller, projectId: 'other-project' },
            { session_ref: ref, mode: 'outline' }
          )
        ).ok
      ).toBe(false)
      expect(
        (
          await ctx.service.executeReadSessionContext(caller, {
            session_ref: 'handoff:forged-token',
            mode: 'outline'
          })
        ).ok
      ).toBe(false)

      ctx.db.db
        .prepare(
          'UPDATE thread_agent_sessions SET native_session_id = ? WHERE thread_id = ? AND agent_id = ?'
        )
        .run('unrelated-session', ctx.thread.id, ctx.newAgent.id)
      const revoked = await ctx.service.executeReadSessionContext(caller, {
        session_ref: ref,
        mode: 'outline'
      })
      expect(revoked.ok).toBe(false)

      // A later switch confirms ownership of a newer session and keeps earlier lineage readable.
      ctx.db.db
        .prepare(
          'UPDATE thread_agent_sessions SET native_session_id = ? WHERE thread_id = ? AND agent_id = ?'
        )
        .run('new-native', ctx.thread.id, ctx.newAgent.id)
      ctx.db.db
        .prepare(
          `INSERT INTO agent_session_handoffs
            (id, project_id, thread_id, agent_id, turn_id, previous_native_session_id,
             previous_engine, previous_engine_name, previous_model_known, previous_model_id,
             previous_model_label, next_engine, next_engine_name, next_model_id,
             next_model_label, next_native_session_id, ref_token, status, created_at, confirmed_at)
           VALUES ('later', ?, ?, ?, 'later-turn', 'new-native', 'codex', 'Codex', 1, 'gpt-5', 'gpt-5',
             'codex', 'Codex', 'gpt-5.1', 'gpt-5.1', 'newest-native', 'later-token', 'confirmed', ?, ?)`
        )
        .run(ctx.project.id, ctx.thread.id, ctx.newAgent.id, Date.now() + 1000, Date.now() + 1000)
      ctx.db.db
        .prepare(
          'UPDATE thread_agent_sessions SET native_session_id = ? WHERE thread_id = ? AND agent_id = ?'
        )
        .run('newest-native', ctx.thread.id, ctx.newAgent.id)
      const lineage = await ctx.service.executeReadSessionContext(caller, {
        session_ref: ref,
        mode: 'outline'
      })
      // The older Claude reference remains readable even though the current session is the later Codex one.
      expect(lineage.ok).toBe(true)

      const search = await ctx.service.executeSearchSessionContext(caller, {
        session_ref: ref,
        query: 'timeout'
      })
      expect(search.ok).toBe(true)
      expect(search.text).toContain('Turn 1')
      ctx.db.db
        .prepare(
          "UPDATE agent_session_handoffs SET previous_native_session_id = 'unrelated' WHERE id = 'later'"
        )
        .run()
      const detached = await ctx.service.executeReadSessionContext(caller, {
        session_ref: ref,
        mode: 'outline'
      })
      expect(detached.ok).toBe(false)
    } finally {
      ctx.db.close()
    }
  })

  it('revokes persisted handoff references when the thread is permanently deleted', async () => {
    const ctx = await setup()
    try {
      confirmEngineSwitch({
        db: ctx.db.db,
        handoff: ctx.handoff,
        agent: ctx.newAgent,
        nativeSessionId: 'new-native'
      })
      ctx.db.db.prepare('DELETE FROM threads WHERE id = ?').run(ctx.thread.id)
      expect(
        ctx.db.db.prepare('SELECT COUNT(*) AS count FROM agent_session_handoffs').get()
      ).toEqual({ count: 0 })
      expect(
        ctx.db.db.prepare('SELECT COUNT(*) AS count FROM thread_agent_runtime_snapshots').get()
      ).toEqual({ count: 0 })
    } finally {
      ctx.db.close()
    }
  })

  it('returns an unavailable explanation when the previous engine has no readable transcript', async () => {
    const ctx = await setup()
    try {
      confirmEngineSwitch({
        db: ctx.db.db,
        handoff: ctx.handoff,
        agent: ctx.newAgent,
        nativeSessionId: 'new-native'
      })
      const caller = {
        projectId: ctx.project.id,
        threadId: ctx.thread.id,
        agentId: ctx.newAgent.id,
        sourceMessageId: ctx.anchor.id
      }
      ctx.db.db
        .prepare(
          `INSERT INTO agent_session_handoffs
            (id, project_id, thread_id, agent_id, turn_id, previous_native_session_id,
             previous_engine, previous_engine_name, previous_model_known, next_engine,
             next_engine_name, ref_token, status, created_at, confirmed_at, next_native_session_id)
           VALUES ('pi-handoff', ?, ?, ?, 'pi-turn', 'pi-session', 'pi', 'Pi', 0, 'codex', 'Codex',
             'pi-token', 'confirmed', ?, ?, 'new-native')`
        )
        .run(ctx.project.id, ctx.thread.id, ctx.newAgent.id, Date.now() + 2000, Date.now() + 2000)
      const result = await ctx.service.executeReadSessionContext(caller, {
        session_ref: 'handoff:pi-token',
        mode: 'outline'
      })
      expect(result.ok).toBe(false)
      expect(result.text).toContain('no longer available')
      expect(result.text).toContain('Cowoo thread history')
    } finally {
      ctx.db.close()
    }
  })
})
