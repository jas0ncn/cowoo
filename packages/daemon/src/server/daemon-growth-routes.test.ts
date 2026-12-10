import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import { CreateAgentInputSchema, type DaemonWsEvent, type TransportKind } from '@cowoo/shared'
import { AgentGrowthStore } from '../agents/agent-growth-store.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { AgentSkillStore } from '../agents/agent-skill-store.js'
import { DistillationCoordinator } from '../agents/distillation-coordinator.js'
import { DomainMapFreshnessMonitor } from '../agents/domain-map-freshness-monitor.js'
import { ProjectDomainMapStore } from '../agents/project-domain-map-store.js'
import { publishUserMessage } from '../chat/messages/record-user-message.js'
import {
  createStreamingAgentMessage,
  insertMessageRow
} from '../chat/messages/thread-message-store.js'
import { buildThreadTurnInput } from '../coordinator/turns/thread-turn-input.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { GrowthSettingsStore } from '../settings/growth-settings-store.js'
import { registerGrowthRoutes } from './daemon-growth-routes.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'

const tempDirs: string[] = []
const openDbs: CowooDatabase[] = []
const monitors: DomainMapFreshnessMonitor[] = []

afterEach(async () => {
  await Promise.all(monitors.splice(0).map((monitor) => monitor.stop()))
  while (openDbs.length > 0) openDbs.pop()?.close()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupServerHarness() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-growth-routes-'))
  tempDirs.push(root)
  const repoDir = join(root, 'order-svc')
  mkdirSync(join(repoDir, 'src', 'checkout'), { recursive: true })
  writeFileSync(join(repoDir, 'src', 'checkout', 'cart.ts'), 'export {}\n')
  writeFileSync(join(repoDir, 'src', 'checkout', 'order.ts'), 'export {}\n')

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
    name: 'OrderSvc',
    repoPaths: [repoDir],
    defaultWorkspaceMode: 'local'
  })
  const agent = repository.createAgent(
    CreateAgentInputSchema.parse({
      scope: 'project',
      projectId: project.id,
      name: 'Backend',
      engine: 'claude'
    })
  )
  const thread = repository.createThread({
    projectId: project.id,
    title: 'Checkout',
    workspaceMode: 'local'
  })

  const events: DaemonWsEvent[] = []
  const broadcast = (event: DaemonWsEvent) => events.push(event)

  const mockAdapter: AgentEngineAdapter = {
    transport: 'claude-sdk',
    runTurn: async function* () {
      yield {
        type: 'message_delta',
        text: JSON.stringify({
          summary: 'Added decision.',
          noChange: false,
          operations: [
            { type: 'write_memory_topic', topic: 'decisions', content: 'Keep idempotency.' }
          ]
        })
      }
      yield { type: 'turn_complete', usage: { inputTokens: 50, outputTokens: 15 } }
    },
    respondInteraction: async () => {}
  }
  const adapters: Record<TransportKind, AgentEngineAdapter> = {
    'claude-sdk': mockAdapter,
    'codex-app-server': { ...mockAdapter, transport: 'codex-app-server' },
    acp: { ...mockAdapter, transport: 'acp' },
    'pi-rpc': { ...mockAdapter, transport: 'pi-rpc' }
  }

  const freshnessMonitor = new DomainMapFreshnessMonitor({
    repository,
    domainMapStore,
    growthStore,
    broadcast
  })
  monitors.push(freshnessMonitor)
  const distillationCoordinator = new DistillationCoordinator({
    db: db.db,
    paths,
    repository,
    memoryStore,
    domainMapStore,
    skillStore,
    growthStore,
    growthSettingsStore,
    adapters,
    loadCatalogs: async () => ({}),
    getQuotas: () => [],
    broadcast
  })

  const turnRunner = new ThreadTurnRunner({
    db: db.db,
    paths,
    repository,
    memoryStore,
    domainMapStore,
    skillStore,
    growthStore,
    distillationCoordinator,
    getDaemonUrl: () => 'http://127.0.0.1:4399',
    daemonToken: 'test-token',
    broadcast
  })

  const app = new Hono()
  registerGrowthRoutes(app, {
    repository,
    domainMapStore,
    skillStore,
    growthStore,
    growthSettingsStore,
    freshnessMonitor,
    distillationCoordinator,
    broadcast
  })
  registerThreadRoutes(app, {
    paths,
    db: db.db,
    repository,
    turnRunner,
    distillationCoordinator,
    broadcast
  })

  const req = (path: string, method = 'GET', body?: unknown) =>
    app.request(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    })

  return {
    root,
    repoDir,
    db,
    paths,
    repository,
    memoryStore,
    domainMapStore,
    skillStore,
    growthStore,
    growthSettingsStore,
    freshnessMonitor,
    distillationCoordinator,
    turnRunner,
    project,
    agent,
    thread,
    events,
    req
  }
}

describe('daemon growth HTTP routes and turn wiring', () => {
  it('handles domain map, freshness check deduplication, skills CRUD, promotion, and growth settings', async () => {
    const h = setupServerHarness()

    const putMap = await h.req(`/api/projects/${h.project.id}/domain-map`, 'PUT', {
      content: [
        '- `order-svc/src/checkout/cart.ts`',
        '- `order-svc/src/checkout/order.ts`',
        '- `order-svc/src/checkout/missing.ts`'
      ].join('\n')
    })
    expect(putMap.status).toBe(200)

    const getMap = await h.req(`/api/projects/${h.project.id}/domain-map`)
    expect(getMap.status).toBe(200)
    expect((await getMap.json()).content).toContain('order-svc/src/checkout/cart.ts')

    const check1 = await h.req(`/api/projects/${h.project.id}/domain-map/check-freshness`, 'POST')
    expect(check1.status).toBe(200)
    const check1Json = await check1.json()
    expect(check1Json.freshness.isStale).toBe(true)
    expect(check1Json.freshness.missingPaths).toEqual(['order-svc/src/checkout/missing.ts'])

    // Second check with same missing paths should dedupe freshness_stale growth event
    await h.req(`/api/projects/${h.project.id}/domain-map/check-freshness`, 'POST')
    const staleEvents = h.events.filter(
      (e) => e.kind === 'agent_growth_event_created' && e.event.kind === 'freshness_stale'
    )
    expect(staleEvents).toHaveLength(1)
    expect(
      h.events.filter((e) => e.kind === 'project_freshness_updated').length
    ).toBeGreaterThanOrEqual(2)

    // Skills CRUD + Promote
    const putSkill = await h.req(`/api/agents/${h.agent.id}/skills/checkout-sop`, 'PUT', {
      name: 'Checkout SOP',
      description: 'Verify cart flow',
      triggers: { keywords: ['checkout'], paths: ['order-svc/src/checkout/**'] },
      content: '# Checkout SOP\nRun vitest.'
    })
    expect(putSkill.status).toBe(200)

    h.growthStore.incrementSkillUsage({
      skillKey: `agent:${h.agent.id}:checkout-sop`,
      skillName: 'Checkout SOP',
      skillScope: 'agent',
      ownerAgentId: h.agent.id
    })

    const listSkills = await h.req(`/api/agents/${h.agent.id}/skills`)
    expect(listSkills.status).toBe(200)
    expect((await listSkills.json()).skills[0]).toMatchObject({
      slug: 'checkout-sop',
      useCount: 1
    })

    const promote = await h.req(`/api/agents/${h.agent.id}/skills/checkout-sop/promote`, 'POST', {
      target: 'project'
    })
    expect(promote.status).toBe(200)
    const promotedFile = join(h.repoDir, '.agents', 'skills', 'checkout-sop', 'SKILL.md')
    expect(existsSync(promotedFile)).toBe(true)
    expect(readFileSync(promotedFile, 'utf8')).toContain('Run vitest.')

    const delSkill = await h.req(`/api/agents/${h.agent.id}/skills/checkout-sop`, 'DELETE')
    expect(delSkill.status).toBe(200)
    expect((await h.req(`/api/agents/${h.agent.id}/skills/checkout-sop`)).status).toBe(404)

    const events = h.growthStore
      .listGrowthEvents()
      .events.filter((event) => event.kind === 'hot_path_update')
    expect(events).toHaveLength(3)
    const revisions = events.flatMap((event) => h.growthStore.listRevisionsForEvent(event.id))
    expect(revisions.map(({ assetKind, operation }) => ({ assetKind, operation }))).toEqual([
      { assetKind: 'skill', operation: 'delete' },
      { assetKind: 'skill', operation: 'create' },
      { assetKind: 'domain_map', operation: 'create' }
    ])
    const deletion = revisions[0]!
    const undo = await h.req(`/api/growth-events/${deletion.growthEventId}/revert`, 'POST')
    expect((await undo.json()).status).toBe('reverted')
    expect((await h.req(`/api/agents/${h.agent.id}/skills/checkout-sop`)).status).toBe(200)

    // Growth settings
    const putSettings = await h.req('/api/settings/growth', 'PUT', {
      autoDistillEnabled: false,
      engineMode: 'auto_lightweight'
    })
    expect(putSettings.status).toBe(200)
    expect((await (await h.req('/api/settings/growth')).json()).settings).toMatchObject({
      autoDistillEnabled: false,
      engineMode: 'auto_lightweight'
    })
  })

  it('handles manual distill, growth events, revisions, read/read-all, revert, skill usage, and system sessions', async () => {
    const h = setupServerHarness()
    insertMessageRow(h.db.db, {
      id: 'm1',
      threadId: h.thread.id,
      senderType: 'agent',
      senderAgentId: h.agent.id,
      targetAgentId: null,
      content: 'Implemented retry',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 1000,
      completedAt: 1001
    })

    const distillRes = await h.req(`/api/threads/${h.thread.id}/distill`, 'POST', {
      agentId: h.agent.id,
      focus: 'idempotency'
    })
    expect(distillRes.status).toBe(200)
    const distillJson = await distillRes.json()
    expect(distillJson.results[0].status).toBe('distilled')

    const sessionsRes = await h.req('/api/system-sessions')
    expect(sessionsRes.status).toBe(200)
    expect((await sessionsRes.json()).total).toBe(1)

    const eventsRes = await h.req('/api/growth-events')
    const eventsJson = await eventsRes.json()
    expect(eventsJson.total).toBe(1)
    const eventId = eventsJson.events[0].id as string

    const revRes = await h.req(`/api/growth-events/${eventId}/revisions`)
    expect(revRes.status).toBe(200)
    expect((await revRes.json()).revisions[0]).toMatchObject({
      assetKind: 'memory_topic',
      assetKey: 'decisions',
      operation: 'create'
    })

    const readRes = await h.req(`/api/growth-events/${eventId}/read`, 'POST')
    expect(readRes.status).toBe(200)
    expect((await readRes.json()).event.readAt).toBeTypeOf('number')

    const readAllRes = await h.req('/api/growth-events/read-all', 'POST', {})
    expect(readAllRes.status).toBe(200)

    const revertRes = await h.req(`/api/growth-events/${eventId}/revert`, 'POST', {})
    expect(revertRes.status).toBe(200)
    expect((await revertRes.json()).status).toBe('reverted')
    expect(await h.memoryStore.readTopicMemory(h.agent, 'decisions')).toBeNull()

    const usageRes = await h.req('/api/skills/usage')
    expect(usageRes.status).toBe(200)
    expect((await usageRes.json()).usage).toEqual([])
  })

  it('matches a personal skill against working-tree changes without a diff quote', async () => {
    const h = setupServerHarness()
    execFileSync('git', ['init', '--quiet', h.repoDir])
    await h.skillStore.writeSkill(h.agent, 'checkout-sop', {
      triggers: { paths: ['order-svc/src/checkout/**'] },
      content: 'Run checkout smoke tests.'
    })
    const input = await buildThreadTurnInput(
      {
        db: h.db.db,
        paths: h.paths,
        repository: h.repository,
        memoryStore: h.memoryStore,
        domainMapStore: h.domainMapStore,
        skillStore: h.skillStore,
        getDaemonUrl: () => 'http://127.0.0.1:4399',
        daemonToken: 'test-token',
        broadcast: (event) => h.events.push(event)
      },
      {
        project: h.project,
        thread: h.thread,
        agent: h.agent,
        teammates: [h.agent],
        agentMessage: createStreamingAgentMessage(h.thread.id, h.agent.id),
        prompt: 'Review this change.'
      },
      new AbortController().signal
    )
    expect(input.prompt).toContain('read_agent_skill("checkout-sop")')
  })

  it('wires growthContext, matchedSkillSlugs, local skill mention tracking, /distill command, and archive flush', async () => {
    const h = setupServerHarness()
    await h.domainMapStore.write(h.project.id, '- `order-svc/src/checkout/`: Checkout domain')
    await h.skillStore.writeSkill(h.agent, 'checkout-sop', {
      name: 'Checkout SOP',
      description: 'Verify checkout edits',
      triggers: { paths: ['order-svc/src/checkout/**'] },
      content: 'Run smoke test'
    })

    const wsSkillFile = join(h.repoDir, '.agents', 'skills', 'deploy-check', 'SKILL.md')
    mkdirSync(join(h.repoDir, '.agents', 'skills', 'deploy-check'), { recursive: true })
    writeFileSync(
      wsSkillFile,
      '---\nname: deploy-check\ndescription: Deploy checks\n---\nCheck env'
    )

    const { userMessage } = publishUserMessage(
      {
        db: h.db.db,
        repository: h.repository,
        growthStore: h.growthStore,
        distillationCoordinator: h.distillationCoordinator,
        broadcast: (e) => h.events.push(e)
      },
      {
        threadId: h.thread.id,
        targetAgentId: h.agent.id,
        content: `Check @[skill:${encodeURIComponent(wsSkillFile)}|deploy-check] in checkout`
      }
    )
    // Wait briefly for async realpath inside recordMentionedLocalSkills
    await new Promise((resolve) => setTimeout(resolve, 40))
    const skillUsage = h.growthStore.listSkillUsage({ scope: 'workspace' })
    expect(skillUsage).toHaveLength(1)
    expect(skillUsage[0]).toMatchObject({ skillName: 'deploy-check', useCount: 1 })

    const agentMessage = createStreamingAgentMessage(
      h.thread.id,
      h.agent.id,
      userMessage.createdAt + 1
    )
    const turnInput = await buildThreadTurnInput(
      {
        db: h.db.db,
        paths: h.paths,
        repository: h.repository,
        memoryStore: h.memoryStore,
        domainMapStore: h.domainMapStore,
        skillStore: h.skillStore,
        growthStore: h.growthStore,
        getDaemonUrl: () => 'http://127.0.0.1:4399',
        daemonToken: 'test-token',
        broadcast: () => {}
      },
      {
        project: h.project,
        thread: h.thread,
        teammates: [h.agent],
        agent: h.agent,
        prompt: 'Inspect the cart change',
        diffReferences: [
          {
            id: 'd1',
            scope: 'file',
            repoId: 'r1',
            repoName: 'order-svc',
            path: 'src/checkout/cart.ts',
            section: 'unstaged',
            additions: 1,
            deletions: 0,
            snippet: ''
          }
        ],
        agentMessage
      },
      new AbortController().signal
    )

    expect(turnInput.systemContext).toContain('order-svc/src/checkout/')
    expect(turnInput.systemContext).toContain('Your Personal Cowoo Skills')
    expect(turnInput.prompt).toContain('read_agent_skill("checkout-sop")')

    // Complete 2 agent turns so archive triggers substantive distillation flush
    insertMessageRow(h.db.db, { ...agentMessage, status: 'done', completedAt: 5000 })
    insertMessageRow(h.db.db, {
      id: 'agent-turn-2',
      threadId: h.thread.id,
      senderType: 'agent',
      senderAgentId: h.agent.id,
      targetAgentId: null,
      content: 'Second turn',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 6000,
      completedAt: 6001
    })

    // /distill command via sendUserMessage does not create thread messages
    const distillSpy = vi.spyOn(h.distillationCoordinator, 'distillThreadNow')
    const msgRes = h.turnRunner.sendUserMessage({
      threadId: h.thread.id,
      targetAgentId: h.agent.id,
      content: '@Backend /distill capture checkout'
    })
    expect(msgRes.userMessage).toBeNull()
    expect(distillSpy).toHaveBeenCalledWith(h.thread.id, {
      agentId: h.agent.id,
      focus: 'capture checkout'
    })

    // Wait for distillThreadNow initiated by /distill before checking archive flush
    await new Promise((resolve) => setTimeout(resolve, 40))
    const archiveSpy = vi.spyOn(h.distillationCoordinator, 'onThreadArchived')
    const archiveRes = await h.req(`/api/threads/${h.thread.id}/archive`, 'POST')
    expect(archiveRes.status).toBe(200)
    expect(archiveSpy).toHaveBeenCalledWith(h.thread.id)
  })
})
