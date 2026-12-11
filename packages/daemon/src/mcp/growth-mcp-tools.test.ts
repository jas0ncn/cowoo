import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentGrowthEvent } from '@cowoo/shared'
import { AgentGrowthStore } from '../agents/agent-growth-store.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { AgentSkillStore } from '../agents/agent-skill-store.js'
import { ProjectDomainMapStore } from '../agents/project-domain-map-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { COWOO_MCP_TOOL_NAMES } from './cowoo-mcp-contract.js'
import { BASE_COWOO_MCP_TOOLS } from './cowoo-mcp-tool-catalog.js'
import { executeCowooMcpTool, type CowooMcpCallerContext } from './cowoo-mcp-tool-executor.js'

const tempDirs: string[] = []
const openDbs: CowooDatabase[] = []

afterEach(() => {
  while (openDbs.length > 0) openDbs.pop()?.close()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupFixture() {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-growth-mcp-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, '.cowoo'))
  const cowooDb = new CowooDatabase(paths.dbFile)
  openDbs.push(cowooDb)

  const memoryStore = new AgentMemoryStore(paths)
  const domainMapStore = new ProjectDomainMapStore(paths)
  const skillStore = new AgentSkillStore(paths)
  const growthStore = new AgentGrowthStore(cowooDb.db, paths, {
    memoryStore,
    domainMapStore,
    skillStore
  })
  const repo = new ProjectRepository(cowooDb.db, paths, memoryStore)
  const project = repo.createProject({
    name: 'GrowthDemo',
    repoPaths: [],
    defaultWorkspaceMode: 'local'
  })
  const agent = repo.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'Checkout',
    engine: 'claude',
    model: null,
    config: {}
  })
  const thread = repo.createThread({ projectId: project.id, title: 'T1' })
  const caller: CowooMcpCallerContext = {
    projectId: project.id,
    threadId: thread.id,
    agentId: agent.id,
    sourceMessageId: 'msg-1'
  }
  const events: AgentGrowthEvent[] = []
  const onDomainMapUpdated = vi.fn()

  return {
    cowooDb,
    paths,
    memoryStore,
    domainMapStore,
    skillStore,
    growthStore,
    project,
    agent,
    thread,
    caller,
    events,
    onDomainMapUpdated,
    deps: {
      db: cowooDb.db,
      paths,
      memoryStore,
      domainMapStore,
      skillStore,
      growthStore,
      onGrowthEventCreated: (event: AgentGrowthEvent) => events.push(event),
      onDomainMapUpdated
    }
  }
}

describe('growth MCP tools', () => {
  it('registers all 5 growth tools statically in BASE_COWOO_MCP_TOOLS', () => {
    const names = BASE_COWOO_MCP_TOOLS.map((tool) => tool.name)
    expect(names).toEqual(
      expect.arrayContaining([
        COWOO_MCP_TOOL_NAMES.readDomainMap,
        COWOO_MCP_TOOL_NAMES.writeDomainMap,
        COWOO_MCP_TOOL_NAMES.readAgentSkill,
        COWOO_MCP_TOOL_NAMES.writeAgentSkill,
        COWOO_MCP_TOOL_NAMES.deleteAgentSkill
      ])
    )
  })

  it('handles domain map, skill CRUD, usage tracking, and hot-path revisions', async () => {
    const f = setupFixture()

    const initialMap = await executeCowooMcpTool(
      f.deps,
      f.caller,
      COWOO_MCP_TOOL_NAMES.readDomainMap,
      {}
    )
    expect(initialMap.isError).toBe(false)
    expect(initialMap.content[0]?.text).toBe('')

    const writeMap = await executeCowooMcpTool(
      f.deps,
      f.caller,
      COWOO_MCP_TOOL_NAMES.writeDomainMap,
      { content: '# Domain Map\n- `order-svc/src/checkout/`' }
    )
    expect(writeMap.isError).toBe(false)
    expect(f.onDomainMapUpdated).toHaveBeenCalledWith(f.project.id)
    expect(
      (await executeCowooMcpTool(f.deps, f.caller, COWOO_MCP_TOOL_NAMES.readDomainMap, {}))
        .content[0]?.text
    ).toContain('order-svc/src/checkout/')

    const writeSkill = await executeCowooMcpTool(
      f.deps,
      f.caller,
      COWOO_MCP_TOOL_NAMES.writeAgentSkill,
      {
        slug: 'smoke-test',
        name: 'Smoke Test',
        description: 'Run checkout smoke test',
        triggers: { keywords: ['smoke'] },
        content: 'Run pnpm test'
      }
    )
    expect(writeSkill.isError).toBe(false)

    const readSkill = await executeCowooMcpTool(
      f.deps,
      f.caller,
      COWOO_MCP_TOOL_NAMES.readAgentSkill,
      { slug: 'smoke-test' }
    )
    expect(readSkill.isError).toBe(false)
    expect(readSkill.content[0]?.text).toContain('Run pnpm test')

    const usage = f.growthStore.listSkillUsage({ scope: 'agent', ownerAgentId: f.agent.id })
    expect(usage).toHaveLength(1)
    expect(usage[0]).toMatchObject({
      skillKey: `agent:${f.agent.id}:smoke-test`,
      useCount: 1
    })

    const delSkill = await executeCowooMcpTool(
      f.deps,
      f.caller,
      COWOO_MCP_TOOL_NAMES.deleteAgentSkill,
      { slug: 'smoke-test' }
    )
    expect(delSkill.isError).toBe(false)

    expect(f.events.map((e) => e.kind)).toEqual([
      'hot_path_update',
      'hot_path_update',
      'hot_path_update'
    ])
    expect(f.events.every((e) => e.triggerSource === 'mcp')).toBe(true)
  })

  it('records revisions on update_identity / write_memory / delete_memory and triggers memory_cap signal above 100 lines', async () => {
    const f = setupFixture()

    await executeCowooMcpTool(f.deps, f.caller, COWOO_MCP_TOOL_NAMES.updateIdentity, {
      scope_summary: 'Owns checkout',
      identity_md: '# Checkout\n## Ownership\n- cart'
    })

    const overCapContent = Array.from({ length: 105 }, (_, i) => `- Entry ${i + 1}`).join('\n')
    const turn2 = { ...f.caller, sourceMessageId: 'msg-2' }
    const capRes = await executeCowooMcpTool(f.deps, turn2, COWOO_MCP_TOOL_NAMES.writeMemory, {
      topic: 'index',
      content: overCapContent
    })
    expect(capRes.isError).toBe(false)
    expect(capRes.content[0]?.text).toContain('Soft Cap Warning')

    const distillState = f.growthStore.getDistillationState(f.thread.id, f.agent.id)
    expect(distillState?.pendingReasons).toContain('memory_cap')
    const identityEvent = f.events.find((event) => event.metadata.assetKind === 'identity')!
    expect(f.growthStore.listRevisionsForEvent(identityEvent.id)[0]).toMatchObject({
      beforeScopeSummary: f.agent.scopeSummary
    })
    expect((await f.growthStore.revertGrowthEvent(identityEvent.id)).status).toBe('reverted')
    expect(
      f.deps.db.prepare('SELECT scope_summary FROM agents WHERE id = ?').get(f.agent.id)
    ).toEqual({ scope_summary: f.agent.scopeSummary })

    await executeCowooMcpTool(f.deps, turn2, COWOO_MCP_TOOL_NAMES.writeMemory, {
      topic: 'pitfalls',
      content: 'Old pitfall'
    })
    await executeCowooMcpTool(
      f.deps,
      { ...f.caller, sourceMessageId: 'msg-3' },
      COWOO_MCP_TOOL_NAMES.deleteMemory,
      {
        topic: 'pitfalls'
      }
    )

    const page = f.growthStore.listGrowthEvents({ agentId: f.agent.id })
    expect(page.total).toBe(3)
    const revisions = f.growthStore.listRevisionsForEvent(page.events[0]!.id)
    expect(revisions[0]).toMatchObject({
      assetKind: 'memory_topic',
      assetKey: 'pitfalls',
      operation: 'delete',
      beforeContent: 'Old pitfall',
      afterContent: null
    })
  })

  it('merges all memory writes from one agent turn into a single revertible event', async () => {
    const f = setupFixture()
    const updated: AgentGrowthEvent[] = []
    const logs: Array<Record<string, unknown>> = []
    const deps = {
      ...f.deps,
      onGrowthEventUpdated: (event: AgentGrowthEvent) => updated.push(event),
      log: (entry: object) => logs.push(entry as Record<string, unknown>)
    }
    const write = (topic: string, content: string) =>
      executeCowooMcpTool(deps, f.caller, COWOO_MCP_TOOL_NAMES.writeMemory, { topic, content })

    await write('editor', 'v1')
    await write('index', '- [editor](editor)')
    await write('editor', 'v2')

    expect(f.events).toHaveLength(1)
    expect(updated).toHaveLength(2)
    const page = f.growthStore.listGrowthEvents({ agentId: f.agent.id })
    expect(page.total).toBe(1)
    expect(page.events[0]?.metadata.changedAssets).toEqual(['memory/editor.md', 'MEMORY.md'])
    expect(page.events[0]?.summary).toBe('@Checkout updated memory/editor.md, MEMORY.md.')
    expect(f.growthStore.listRevisionsForEvent(page.events[0]!.id)).toHaveLength(3)
    expect(logs.map((entry) => entry.merged)).toEqual([false, true, true])
    expect(logs[0]).toMatchObject({ event: 'growth_hot_path_write', asset: 'memory/editor.md' })

    expect((await f.growthStore.revertGrowthEvent(page.events[0]!.id)).status).toBe('reverted')
    expect(await f.memoryStore.readTopicMemory(f.agent, 'editor')).toBeNull()
    expect(await f.memoryStore.readMemoryIndexSnapshot(f.agent)).toBeNull()

    await executeCowooMcpTool(
      deps,
      { ...f.caller, sourceMessageId: 'msg-next' },
      COWOO_MCP_TOOL_NAMES.writeMemory,
      { topic: 'editor', content: 'v3' }
    )
    expect(f.events).toHaveLength(2)
  })
})
