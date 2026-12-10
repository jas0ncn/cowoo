import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEngineAdapter, AgentTurnInput } from '@cowoo/agent-engine'
import {
  CreateAgentInputSchema,
  type DaemonWsEvent,
  type EngineKind,
  type EngineModelCatalog,
  type TransportKind,
  type UnifiedAgentEvent
} from '@cowoo/shared'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { GrowthSettingsStore } from '../settings/growth-settings-store.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { AgentGrowthStore } from './agent-growth-store.js'
import { AgentMemoryStore } from './agent-memory-store.js'
import { AgentSkillStore } from './agent-skill-store.js'
import { detectChatCorrectionSignal, DistillationCoordinator } from './distillation-coordinator.js'
import { ProjectDomainMapStore } from './project-domain-map-store.js'

const tempDirs: string[] = []
const openDbs: CowooDatabase[] = []

afterEach(() => {
  while (openDbs.length > 0) openDbs.pop()?.close()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeMockAdapter(
  transport: TransportKind,
  handler: (input: AgentTurnInput) => AsyncGenerator<UnifiedAgentEvent>
): AgentEngineAdapter {
  return {
    transport,
    runTurn: handler,
    respondInteraction: async () => {}
  }
}

function createHarness(options?: {
  readonly activeThread?: () => boolean
  readonly onRunTurn?: (input: AgentTurnInput) => AsyncGenerator<UnifiedAgentEvent>
  readonly catalogs?: Partial<Record<EngineKind, EngineModelCatalog>>
}) {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-distill-test-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const db = new CowooDatabase(':memory:')
  openDbs.push(db)

  const memoryStore = new AgentMemoryStore(paths)
  const domainMapStore = new ProjectDomainMapStore(paths)
  const skillStore = new AgentSkillStore(paths)
  const growthSettingsStore = new GrowthSettingsStore(paths)
  const repository = new ProjectRepository(db.db, paths, memoryStore)
  const growthStore = new AgentGrowthStore(db.db, paths, {
    memoryStore,
    domainMapStore,
    skillStore
  })

  const project = repository.createProject({
    name: 'Checkout',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const agent = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'Backend',
      engine: 'claude',
      model: 'claude-sonnet-4-5'
    })
  )
  const thread = repository.createThread({
    projectId: project.id,
    title: 'Fix retry bug',
    workspaceMode: 'local'
  })

  const events: DaemonWsEvent[] = []
  const turnCalls: AgentTurnInput[] = []
  const defaultHandler = async function* (
    input: AgentTurnInput
  ): AsyncGenerator<UnifiedAgentEvent> {
    turnCalls.push(input)
    yield { type: 'session_init', nativeSessionId: `ephemeral-${turnCalls.length}` }
    yield { type: 'turn_model', model: input.model ?? 'claude-sonnet-4-5' }
    yield {
      type: 'message_delta',
      text: JSON.stringify({
        summary: 'Captured retry pitfall and smoke skill.',
        noChange: false,
        operations: [
          {
            type: 'write_memory_topic',
            topic: 'pitfalls',
            content: '# Pitfalls\n- Always pass idempotency keys on retries.'
          },
          {
            type: 'upsert_skill',
            slug: 'retry-check',
            name: 'Retry Check',
            description: 'Verify retry idempotency.',
            triggers: { keywords: ['retry'] },
            content: 'Check idempotency key headers.'
          }
        ]
      })
    }
    yield {
      type: 'turn_complete',
      usage: { inputTokens: 120, outputTokens: 45, costUsd: 0.002 }
    }
  }

  const handler = options?.onRunTurn
    ? async function* (input: AgentTurnInput): AsyncGenerator<UnifiedAgentEvent> {
        turnCalls.push(input)
        yield* options.onRunTurn!(input)
      }
    : defaultHandler

  const adapters: Record<TransportKind, AgentEngineAdapter> = {
    'claude-sdk': makeMockAdapter('claude-sdk', handler),
    'codex-app-server': makeMockAdapter('codex-app-server', handler),
    acp: makeMockAdapter('acp', handler),
    'pi-rpc': makeMockAdapter('pi-rpc', handler)
  }

  let nowValue = 1_000_000
  const coordinator = new DistillationCoordinator({
    db: db.db,
    paths,
    repository,
    memoryStore,
    domainMapStore,
    skillStore,
    growthStore,
    growthSettingsStore,
    adapters,
    loadCatalogs: async () => options?.catalogs ?? {},
    getQuotas: () => [],
    hasActiveTurnsInThread: () => options?.activeThread?.() ?? false,
    now: () => nowValue,
    broadcast: (event) => events.push(event)
  })

  return {
    db,
    paths,
    repository,
    memoryStore,
    domainMapStore,
    skillStore,
    growthSettingsStore,
    growthStore,
    project,
    agent,
    thread,
    events,
    turnCalls,
    coordinator,
    setNow: (value: number) => {
      nowValue = value
    }
  }
}

function seedTurn(
  h: ReturnType<typeof createHarness>,
  userText: string,
  agentText: string,
  createdAt: number
): { userId: string; agentMsgId: string } {
  const userMsg = createUserMessage(h.thread.id, h.agent.id, userText, createdAt)
  insertMessageRow(h.db.db, userMsg)
  const agentMsgId = `agent-msg-${createdAt}`
  insertMessageRow(h.db.db, {
    id: agentMsgId,
    threadId: h.thread.id,
    senderType: 'agent',
    senderAgentId: h.agent.id,
    targetAgentId: null,
    content: agentText,
    turnAnchor: true,
    steps: [],
    status: 'done',
    usage: null,
    createdAt: createdAt + 1,
    completedAt: createdAt + 2
  })
  return { userId: userMsg.id, agentMsgId }
}

describe('detectChatCorrectionSignal', () => {
  it('detects EN and ZH correction phrases while ignoring code blocks and commands', () => {
    expect(detectChatCorrectionSignal('Wrong, use atomic rename here instead of writeFile')).toBe(
      true
    )
    expect(detectChatCorrectionSignal('不对，这里漏了幂等键检查')).toBe(true)
    expect(detectChatCorrectionSignal('No, that does not work on Windows')).toBe(true)
    expect(detectChatCorrectionSignal('How does checkout retry work?')).toBe(false)
    expect(
      detectChatCorrectionSignal('Here is a log:\n```ts\nthrow new Error("wrong token")\n```')
    ).toBe(false)
    expect(detectChatCorrectionSignal('/distill capture retry patterns')).toBe(false)
    expect(detectChatCorrectionSignal('/learn check this repo')).toBe(false)
  })
})

describe('DistillationCoordinator', () => {
  it('restores an earlier asset when a subsequent distillation write fails', async () => {
    const h = createHarness()
    seedTurn(h, 'Fix retries', 'Added idempotency keys.', 10_000)
    await h.memoryStore.writeTopicMemory(h.agent, 'pitfalls', 'Original pitfalls')
    const writeSkill = vi.spyOn(h.skillStore, 'writeSkill').mockImplementationOnce(async () => {
      expect(await h.memoryStore.readTopicMemory(h.agent, 'pitfalls')).not.toBe('Original pitfalls')
      expect(
        h.db.db
          .prepare(
            'SELECT COUNT(*) AS count FROM agent_asset_revisions r JOIN agent_growth_events e ON e.id = r.growth_event_id WHERE e.apply_owner_pid IS NOT NULL'
          )
          .get()
      ).toEqual({ count: 2 })
      throw new Error('Disk full')
    })

    const { results } = await h.coordinator.distillThreadNow(h.thread.id)

    expect(writeSkill).toHaveBeenCalledOnce()
    expect(results[0]).toMatchObject({ status: 'error', errorMessage: 'Disk full' })
    expect(await h.memoryStore.readTopicMemory(h.agent, 'pitfalls')).toBe('Original pitfalls')
    expect(h.growthStore.listGrowthEvents().events).toEqual([])
    expect(h.events).toEqual([])
    expect(h.growthStore.getDistillationState(h.thread.id, h.agent.id)).toBeNull()

    const retry = await h.coordinator.distillThreadNow(h.thread.id)
    expect(retry.results[0]?.status).toBe('distilled')
    expect(h.growthStore.listRevisionsForEvent(retry.results[0]!.event!.id)[0]?.beforeContent).toBe(
      'Original pitfalls'
    )
  })

  it('preserves a Domain Map edited while a distillation proposal is running', async () => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const h = createHarness({
      onRunTurn: async function* (input) {
        expect(input.prompt).toContain('Original map')
        entered.resolve()
        await release.promise
        yield {
          type: 'message_delta',
          text: JSON.stringify({
            summary: 'Updated map',
            noChange: false,
            operations: [
              { type: 'write_memory_topic', topic: 'pitfalls', content: 'Retry notes' },
              { type: 'update_domain_map', content: 'Map proposed from the original' }
            ]
          })
        }
        yield { type: 'turn_complete' }
      }
    })
    seedTurn(h, 'Fix retries', 'Added idempotency keys.', 10_000)
    await h.domainMapStore.write(h.project.id, 'Original map')

    const job = h.coordinator.distillThreadNow(h.thread.id)
    await entered.promise
    await h.domainMapStore.write(h.project.id, 'Map updated by the user')
    release.resolve()

    const { results } = await job
    expect(results[0]).toMatchObject({
      status: 'error',
      errorMessage: 'Asset changed while preparing distillation: DOMAIN_MAP.md'
    })
    expect(await h.domainMapStore.read(h.project.id)).toBe('Map updated by the user')
    expect(await h.memoryStore.readTopicMemory(h.agent, 'pitfalls')).toBeNull()
    expect(h.growthStore.listGrowthEvents().events).toEqual([])
  })

  it('keeps a correction completed during an active distillation for the next sweep', async () => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const h = createHarness({
      onRunTurn: async function* (input) {
        if (input.prompt.includes('First verified fix')) {
          entered.resolve()
          await release.promise
        }
        yield { type: 'message_delta', text: '{"noChange":true}' }
        yield { type: 'turn_complete' }
      }
    })
    const signal = (activityAt: number) =>
      h.coordinator.recordTurnSignals({
        threadId: h.thread.id,
        agentId: h.agent.id,
        status: 'done',
        userMessageText: 'Wrong, use idempotency keys.',
        activityAt
      })
    const first = seedTurn(h, 'First correction', 'First verified fix', 10_000)
    signal(10_002)

    const job = h.coordinator.distillThreadNow(h.thread.id)
    await entered.promise
    const second = seedTurn(h, 'Second correction', 'Second verified fix', 20_000)
    signal(20_002)
    release.resolve()

    expect((await job).results[0]?.status).toBe('no_change')
    expect(h.growthStore.getDistillationState(h.thread.id, h.agent.id)).toMatchObject({
      lastDistilledMessageId: first.agentMsgId,
      pendingSignalCount: 1,
      pendingReasons: ['chat_correction']
    })

    const next = await h.coordinator.sweepDueIdleDistillations(20_002 + 15 * 60_000)
    expect(next[0]?.status).toBe('no_change')
    expect(h.turnCalls[1]?.prompt).toContain('Second verified fix')
    expect(h.turnCalls[1]?.prompt).not.toContain('First verified fix')
    expect(h.growthStore.getDistillationState(h.thread.id, h.agent.id)).toMatchObject({
      lastDistilledMessageId: second.agentMsgId,
      pendingSignalCount: 0
    })
  })

  it('accumulates Diff Q&A and chat correction signals and coalesces idle sweep into one session', async () => {
    const h = createHarness()
    seedTurn(h, '@Backend fix checkout', 'Fixed checkout.', 10_000)

    h.coordinator.recordTurnSignals({
      threadId: h.thread.id,
      agentId: h.agent.id,
      status: 'done',
      diffRefs: [
        {
          id: 'diff-1',
          scope: 'line',
          repoId: 'r1',
          repoName: 'order-svc',
          path: 'src/retry.ts',
          section: 'unstaged',
          side: 'new',
          startLine: 10,
          endLine: 12,
          additions: 2,
          deletions: 1,
          snippet: '+retry()'
        }
      ],
      activityAt: 20_000
    })

    h.coordinator.recordTurnSignals({
      threadId: h.thread.id,
      agentId: h.agent.id,
      status: 'done',
      userMessageText: '不对，这里漏了幂等校验',
      hasPriorAgentTurn: true,
      activityAt: 30_000
    })

    // Ignored when status !== 'done'
    h.coordinator.recordTurnSignals({
      threadId: h.thread.id,
      agentId: h.agent.id,
      status: 'aborted',
      userMessageText: 'Wrong',
      hasPriorAgentTurn: true,
      activityAt: 40_000
    })

    const stateBefore = h.growthStore.getDistillationState(h.thread.id, h.agent.id)
    expect(stateBefore?.pendingSignalCount).toBe(2)
    expect(stateBefore?.pendingReasons).toEqual(['diff_correction', 'chat_correction'])

    // Before 15m idle window: nothing sweeps
    const tooEarly = await h.coordinator.sweepDueIdleDistillations(40_000 + 5 * 60_000)
    expect(tooEarly).toHaveLength(0)

    // After 15m idle window: coalesces into 1 distillation turn
    const dueTime = 40_000 + 16 * 60_000
    h.setNow(dueTime)
    const results = await h.coordinator.sweepDueIdleDistillations(dueTime)
    expect(results).toHaveLength(1)
    expect(results[0]?.status).toBe('distilled')
    expect(h.turnCalls).toHaveLength(1)

    // Verify applied files & events & no pollution of thread_agent_sessions or messages
    expect(await h.memoryStore.readTopicMemory(h.agent, 'pitfalls')).toContain('idempotency keys')
    expect((await h.skillStore.readSkill(h.agent, 'retry-check'))?.content).toContain(
      'idempotency key headers'
    )
    expect(
      h.db.db.prepare('SELECT 1 FROM thread_agent_sessions WHERE thread_id = ?').get(h.thread.id)
    ).toBeUndefined()
    expect(h.events.some((e) => e.kind === 'agent_growth_event_created')).toBe(true)

    const sessions = h.growthStore.listSystemSessions({ agentId: h.agent.id })
    expect(sessions.total).toBe(1)
    expect(sessions.sessions[0]).toMatchObject({
      status: 'done',
      usage: { inputTokens: 120, outputTokens: 45, costUsd: 0.002 }
    })

    const stateAfter = h.growthStore.getDistillationState(h.thread.id, h.agent.id)
    expect(stateAfter?.pendingSignalCount).toBe(0)
    expect(stateAfter?.lastDistilledMessageId).toBeTruthy()
  })

  it('falls back to target agent own engine/model on runtime failure and audits both runs', async () => {
    const h = createHarness({
      catalogs: {
        claude: {
          engine: 'claude',
          defaultModel: 'claude-sonnet-4-5',
          models: [
            {
              id: 'claude-haiku-4-5-20251001',
              label: 'Claude Haiku 4.5',
              reasoningLevels: ['low', 'high']
            },
            {
              id: 'claude-sonnet-4-5',
              label: 'Claude Sonnet 4.5',
              reasoningLevels: ['low', 'medium']
            }
          ]
        }
      },
      onRunTurn: async function* (input) {
        if (input.model === 'claude-haiku-4-5-20251001') {
          yield { type: 'error', message: 'Quota exceeded on haiku', recoverable: false }
          return
        }
        yield {
          type: 'message_delta',
          text: JSON.stringify({
            summary: 'Fallback succeeded.',
            noChange: false,
            operations: [
              { type: 'write_memory_topic', topic: 'decisions', content: 'Use backoff.' }
            ]
          })
        }
        yield { type: 'turn_complete', usage: { inputTokens: 80, outputTokens: 20 } }
      }
    })
    await h.growthSettingsStore.update({ engineMode: 'auto_lightweight' })
    seedTurn(h, '@Backend fix retry', 'Done', 10_000)

    const { results } = await h.coordinator.distillThreadNow(h.thread.id, {
      focus: 'retry decisions'
    })
    expect(results).toHaveLength(1)
    expect(results[0]?.status).toBe('distilled')
    expect(h.turnCalls.map((c) => c.model)).toEqual([
      'claude-haiku-4-5-20251001',
      'claude-sonnet-4-5'
    ])

    const sessions = h.growthStore.listSystemSessions({ agentId: h.agent.id })
    expect(sessions.total).toBe(2)
    expect(sessions.sessions.map((s) => s.status)).toEqual(['done', 'error'])
    expect(sessions.sessions[1]?.errorMessage).toContain('Quota exceeded')
  })

  it('writes nothing and emits no event when noChange is true, while advancing watermark', async () => {
    const h = createHarness({
      onRunTurn: async function* () {
        yield {
          type: 'message_delta',
          text: '```json\n{"summary":"","noChange":true,"operations":[]}\n```'
        }
        yield { type: 'turn_complete' }
      }
    })
    const { agentMsgId } = seedTurn(h, '@Backend hi', 'Hello', 10_000)

    const { results } = await h.coordinator.distillThreadNow(h.thread.id)
    expect(results[0]?.status).toBe('no_change')
    expect(h.events).toHaveLength(0)
    expect(h.growthStore.listGrowthEvents().total).toBe(0)
    expect(
      h.growthStore.getDistillationState(h.thread.id, h.agent.id)?.lastDistilledMessageId
    ).toBe(agentMsgId)
  })

  it('flushes substantive thread archive and skips trivial single-turn archive', async () => {
    const h = createHarness()
    seedTurn(h, '@Backend hi', 'Hello', 10_000)

    // Only 1 turn, no signals, no git edits -> skipped
    expect(await h.coordinator.onThreadArchived(h.thread.id)).toEqual([])

    // Second completed turn -> substantive threshold >= 2 met
    seedTurn(h, '@Backend implement feature', 'Implemented', 20_000)
    const flushed = await h.coordinator.onThreadArchived(h.thread.id)
    expect(flushed).toHaveLength(1)
    expect(flushed[0]?.status).toBe('distilled')
  })

  it('counts one completed turn even when the agent publishes several messages', async () => {
    const h = createHarness()
    const { agentMsgId } = seedTurn(h, 'Fix retries', 'Added idempotency keys.', 10_000)
    for (const sequence of [1, 2]) {
      insertMessageRow(h.db.db, {
        id: `publication-${sequence}`,
        threadId: h.thread.id,
        senderType: 'agent',
        senderAgentId: h.agent.id,
        targetAgentId: null,
        turnId: agentMsgId,
        content: 'Published a detail.',
        steps: [],
        status: 'done',
        usage: null,
        createdAt: 10_001 + sequence,
        completedAt: 10_001 + sequence
      })
    }
    expect(await h.coordinator.onThreadArchived(h.thread.id)).toEqual([])
    expect(h.turnCalls).toHaveLength(0)
  })

  it('serializes concurrent distillation jobs via max-1 FIFO queue', async () => {
    let activeCount = 0
    let maxObserved = 0
    const h = createHarness({
      onRunTurn: async function* () {
        activeCount++
        maxObserved = Math.max(maxObserved, activeCount)
        await new Promise((resolve) => setTimeout(resolve, 25))
        activeCount--
        yield {
          type: 'message_delta',
          text: JSON.stringify({ summary: '', noChange: true, operations: [] })
        }
        yield { type: 'turn_complete' }
      }
    })
    const thread2 = h.repository.createThread({
      projectId: h.project.id,
      title: 'Second thread',
      workspaceMode: 'local'
    })
    seedTurn(h, '@Backend a', 'b', 10_000)
    insertMessageRow(h.db.db, createUserMessage(thread2.id, h.agent.id, '@Backend c', 20_000))
    insertMessageRow(h.db.db, {
      id: 't2-agent',
      threadId: thread2.id,
      senderType: 'agent',
      senderAgentId: h.agent.id,
      targetAgentId: null,
      content: 'd',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 20_001,
      completedAt: 20_002
    })

    const [r1, r2] = await Promise.all([
      h.coordinator.distillThreadNow(h.thread.id),
      h.coordinator.distillThreadNow(thread2.id)
    ])
    expect(r1.results[0]?.status).toBe('no_change')
    expect(r2.results[0]?.status).toBe('no_change')
    expect(maxObserved).toBe(1)
  })

  it('prunes retention at most once every 24 hours on idle sweeps and swallows non-fatal errors', async () => {
    const h = createHarness()
    const dayMs = 24 * 60 * 60 * 1000
    const pruneSpy = vi.spyOn(h.growthStore, 'pruneRetention')

    await h.coordinator.sweepDueIdleDistillations(1_000_000)
    await h.coordinator.sweepDueIdleDistillations(1_000_000 + 2 * 60 * 60 * 1000)
    expect(pruneSpy).toHaveBeenCalledTimes(1)
    expect(pruneSpy).toHaveBeenLastCalledWith({ now: 1_000_000 })

    pruneSpy.mockImplementationOnce(() => {
      throw new Error('disk busy')
    })
    await expect(h.coordinator.sweepDueIdleDistillations(1_000_000 + dayMs)).resolves.toEqual([])
    expect(pruneSpy).toHaveBeenCalledTimes(2)
  })

  it('cleans up ephemeral Pi session directory after distillation turn completes', async () => {
    let observedSessionDir: string | undefined
    const h = createHarness({
      onRunTurn: async function* (input) {
        observedSessionDir = input.nativeSessionDirectory
        if (observedSessionDir) {
          mkdirSync(observedSessionDir, { recursive: true })
          writeFileSync(join(observedSessionDir, 'session.jsonl'), '{"type":"session"}\n')
        }
        yield {
          type: 'message_delta',
          text: JSON.stringify({ summary: '', noChange: true, operations: [] })
        }
        yield { type: 'turn_complete' }
      }
    })
    const piAgent = h.repository.createAgent(
      CreateAgentInputSchema.parse({
        scope: 'project',
        projectId: h.project.id,
        name: 'PiReviewer',
        engine: 'pi',
        model: 'pi-default'
      })
    )
    const userMsg = createUserMessage(h.thread.id, piAgent.id, '@PiReviewer check', 10_000)
    insertMessageRow(h.db.db, userMsg)
    insertMessageRow(h.db.db, {
      id: 'pi-agent-msg',
      threadId: h.thread.id,
      senderType: 'agent',
      senderAgentId: piAgent.id,
      targetAgentId: null,
      content: 'Checked.',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 10_001,
      completedAt: 10_002
    })

    const { results } = await h.coordinator.distillThreadNow(h.thread.id, { agentId: piAgent.id })
    expect(results[0]?.status).toBe('no_change')
    expect(observedSessionDir).toContain('distill-pi-sessions')
    expect(existsSync(observedSessionDir!)).toBe(false)
  })
})
