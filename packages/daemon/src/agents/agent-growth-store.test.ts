import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { agentRootDir, resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AgentGrowthStore } from './agent-growth-store.js'
import { AgentMemoryStore } from './agent-memory-store.js'
import { AgentSkillStore } from './agent-skill-store.js'
import { ProjectDomainMapStore } from './project-domain-map-store.js'

const tempDirs: string[] = []
const openDbs: CowooDatabase[] = []

function setupStore(): {
  root: string
  db: CowooDatabase
  store: AgentGrowthStore
  memoryStore: AgentMemoryStore
  domainMapStore: ProjectDomainMapStore
  skillStore: AgentSkillStore
} {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-growth-store-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(root)
  const db = new CowooDatabase(':memory:')
  openDbs.push(db)

  db.db
    .exec(`INSERT INTO projects(id,name,repos_json,created_at,updated_at) VALUES ('p1','P1','[]',1,1);
    INSERT INTO agents(id,scope,project_id,name,engine,transport,created_at,updated_at) VALUES
    ('a1','project','p1','A1','codex','codex-app-server',1,1),
    ('a2','project','p1','A2','codex','codex-app-server',1,1);`)
  const memoryStore = new AgentMemoryStore(paths, { db: db.db })
  const domainMapStore = new ProjectDomainMapStore(paths)
  const skillStore = new AgentSkillStore(paths)
  const store = new AgentGrowthStore(db.db, paths, {
    memoryStore,
    domainMapStore,
    skillStore
  })

  return { root, db, store, memoryStore, domainMapStore, skillStore }
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

function makeTopicRevision(key: string) {
  return {
    assetKind: 'memory_topic' as const,
    assetKey: key,
    operation: 'create' as const,
    beforeContent: null,
    afterContent: `# ${key}\n`
  }
}

describe('AgentGrowthStore', () => {
  it('records growth events with revisions, paginates, and marks read', () => {
    const { store } = setupStore()

    const ev1 = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      threadId: 't1',
      kind: 'distilled',
      triggerSource: 'diff_correction',
      title: 'Updated pitfalls',
      summary: 'Recorded checkout pitfall',
      createdAt: 1000,
      revisions: [
        {
          assetKind: 'memory_topic',
          assetKey: 'pitfalls',
          operation: 'create',
          beforeContent: null,
          afterContent: '# Pitfalls\n'
        }
      ]
    })
    const ev2 = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a2',
      threadId: 't1',
      kind: 'hot_path_update',
      triggerSource: 'mcp',
      title: 'Updated domain map',
      summary: 'Added billing path',
      createdAt: 2000
    })

    const page = store.listGrowthEvents({ limit: 1, offset: 0 })
    expect(page.total).toBe(2)
    expect(page.unreadCount).toBe(2)
    expect(page.events.map((e) => e.id)).toEqual([ev2.id])

    const revisions = store.listRevisionsForEvent(ev1.id)
    expect(revisions).toHaveLength(1)
    expect(revisions[0]?.assetKey).toBe('pitfalls')

    const readEv1 = store.markEventRead(ev1.id, 3000)
    expect(readEv1?.readAt).toBe(3000)
    expect(store.listGrowthEvents({ unreadOnly: true }).events.map((e) => e.id)).toEqual([ev2.id])

    expect(store.markAllEventsRead({ projectId: 'p1' }, 4000)).toBe(1)
    expect(store.listGrowthEvents().unreadCount).toBe(0)
  })

  it('reverts create, update, and delete revisions across all asset kinds and detects conflicts', async () => {
    const { root, store, memoryStore, domainMapStore, skillStore } = setupStore()
    const paths = resolveCowooPaths(root)
    const agent = { id: 'a1', scope: 'project' as const, projectId: 'p1' }

    await memoryStore.writeIdentity(agent, 'old identity')
    await domainMapStore.write('p1', 'old map')
    await memoryStore.writeMemoryIndex(agent, 'old index')
    await memoryStore.writeTopicMemory(agent, 'decisions', 'old decision')

    await memoryStore.writeIdentity(agent, 'new identity')
    await domainMapStore.write('p1', 'new map')
    await memoryStore.writeMemoryIndex(agent, 'new index')
    await memoryStore.deleteTopicMemory(agent, 'decisions')
    const skillContent = '---\nname: smoke\ndescription: Smoke test\n---\nRun it\n'
    await skillStore.writeSkill(agent, 'smoke', { content: skillContent })

    const event = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Multi-asset update',
      summary: 'Updated 5 assets',
      revisions: [
        {
          assetKind: 'identity',
          assetKey: 'IDENTITY.md',
          operation: 'update',
          beforeContent: 'old identity',
          afterContent: 'new identity'
        },
        {
          assetKind: 'domain_map',
          assetKey: 'DOMAIN_MAP.md',
          operation: 'update',
          beforeContent: 'old map',
          afterContent: 'new map'
        },
        {
          assetKind: 'memory_index',
          assetKey: 'MEMORY.md',
          operation: 'update',
          beforeContent: 'old index',
          afterContent: 'new index'
        },
        {
          assetKind: 'memory_topic',
          assetKey: 'decisions',
          operation: 'delete',
          beforeContent: 'old decision',
          afterContent: null
        },
        {
          assetKind: 'skill',
          assetKey: 'smoke',
          operation: 'create',
          beforeContent: null,
          afterContent: skillContent
        }
      ]
    })

    // Simulate manual divergence on DOMAIN_MAP.md before reverting.
    await domainMapStore.write('p1', 'manually edited map')
    const conflict = await store.revertGrowthEvent(event.id)
    expect(conflict.status).toBe('conflict')
    if (conflict.status === 'conflict') {
      expect(conflict.conflicts).toHaveLength(1)
      expect(conflict.conflicts[0]?.assetKind).toBe('domain_map')
    }

    // Restore expected content for clean revert check.
    await domainMapStore.write('p1', 'new map')
    const reverted = await store.revertGrowthEvent(event.id)
    expect(reverted.status).toBe('reverted')

    expect(await memoryStore.readIdentity(agent)).toBe('old identity')
    expect(await domainMapStore.read('p1')).toBe('old map')
    expect(await memoryStore.readMemoryIndex(agent)).toBe('old index')
    expect(await memoryStore.readTopicMemory(agent, 'decisions')).toBe('old decision')
    expect(await skillStore.readSkill(agent, 'smoke')).toBeNull()

    expect(await store.revertGrowthEvent(event.id)).toMatchObject({ status: 'already_reverted' })

    // Verify force override works when current content diverged.
    await memoryStore.writeTopicMemory(agent, 'pitfalls', 'manual edit')
    const ev2 = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Create pitfall',
      summary: 'Created pitfalls',
      revisions: [
        {
          assetKind: 'memory_topic',
          assetKey: 'pitfalls',
          operation: 'create',
          beforeContent: null,
          afterContent: 'distilled pitfall'
        }
      ]
    })
    const forced = await store.revertGrowthEvent(ev2.id, { force: true })
    expect(forced.status).toBe('reverted')
    expect(await memoryStore.readTopicMemory(agent, 'pitfalls')).toBeNull()
    expect(await memoryStore.memoryEntryState(agent, 'pitfalls')).toBe('archived')
    expect(() =>
      readFileSync(join(agentRootDir(paths, 'project', 'a1', 'p1'), 'memory', 'pitfalls.md'))
    ).toThrow()
  })

  it('recovers a pending batch from an exited process without overwriting newer edits', async () => {
    const { db, store, memoryStore } = setupStore()
    const target = { id: 'a1', projectId: 'p1', scope: 'project' as const }
    const event = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Pending batch',
      summary: 'Pending batch',
      revisions: ['pitfalls', 'decisions'].map((assetKey) => ({
        assetKind: 'memory_topic',
        assetKey,
        operation: 'update',
        beforeContent: 'Original',
        afterContent: 'Generated'
      }))
    })
    const owner = db.db.prepare('UPDATE agent_growth_events SET apply_owner_pid = ? WHERE id = ?')
    owner.run(process.pid, event.id)
    await memoryStore.writeTopicMemory(target, 'pitfalls', 'Generated')
    await memoryStore.writeTopicMemory(target, 'decisions', 'Newer edit')

    await store.recoverPendingAssetChanges()
    expect(await memoryStore.readTopicMemory(target, 'pitfalls')).toBe('Generated')

    const exited = spawnSync(process.execPath, ['-e', ''])
    expect(exited.status).toBe(0)
    owner.run(exited.pid, event.id)
    await store.recoverPendingAssetChanges()

    expect(await memoryStore.readTopicMemory(target, 'pitfalls')).toBe('Original')
    expect(await memoryStore.readTopicMemory(target, 'decisions')).toBe('Newer edit')
    expect(store.listRevisionsForEvent(event.id)).toEqual([])
    expect(store.getGrowthEvent(event.id)).toBeNull()
  })

  it('tracks distillation signals, idle due sweeps, watermarks, skill usage, and system sessions', () => {
    const { store } = setupStore()

    const s1 = store.recordDistillationSignal({
      threadId: 't1',
      agentId: 'a1',
      reason: 'diff_correction',
      activityAt: 1000
    })
    expect(s1.pendingSignalCount).toBe(1)
    expect(s1.pendingReasons).toEqual(['diff_correction'])

    const s2 = store.recordDistillationSignal({
      threadId: 't1',
      agentId: 'a1',
      reason: 'diff_correction',
      activityAt: 2000
    })
    expect(s2.pendingSignalCount).toBe(2)
    expect(s2.pendingReasons).toEqual(['diff_correction'])

    // Due-ness follows the oldest pending signal, not the latest activity.
    store.touchThreadActivity('t1', 'a1', 5000)
    expect(store.listDueDistillationStates(999)).toEqual([])
    expect(store.listDueDistillationStates(1000)).toHaveLength(1)

    const distilled = store.markDistilled({
      threadId: 't1',
      agentId: 'a1',
      lastDistilledMessageId: 'msg-9',
      distilledAt: 6000
    })
    expect(distilled.pendingSignalCount).toBe(0)
    expect(distilled.lastDistilledMessageId).toBe('msg-9')
    expect(store.listDueDistillationStates(99999)).toEqual([])

    store.incrementSkillUsage({
      skillKey: 'agent:a1:smoke',
      skillName: 'smoke',
      skillScope: 'agent',
      ownerAgentId: 'a1',
      usedByAgentId: 'a1',
      threadId: 't1',
      usedAt: 100
    })
    const usage = store.incrementSkillUsage({
      skillKey: 'agent:a1:smoke',
      skillName: 'smoke',
      skillScope: 'agent',
      ownerAgentId: 'a1',
      usedByAgentId: 'a1',
      threadId: 't2',
      usedAt: 200
    })
    expect(usage.useCount).toBe(2)
    expect(store.listSkillUsage({ scope: 'agent', ownerAgentId: 'a1' })).toHaveLength(1)

    const session = store.createSystemSession({
      purpose: 'distillation',
      triggerSource: 'diff_correction',
      projectId: 'p1',
      agentId: 'a1',
      threadId: 't1',
      engine: 'claude',
      model: 'claude-haiku-4-5',
      startedAt: 1000
    })
    expect(session.status).toBe('running')

    const completed = store.updateSystemSession(session.id, {
      status: 'done',
      completedAt: 2500,
      usage: { inputTokens: 120, outputTokens: 45, costUsd: 0.002 }
    })
    expect(completed?.durationMs).toBe(1500)
    expect(completed?.usage).toEqual({ inputTokens: 120, outputTokens: 45, costUsd: 0.002 })

    const page = store.listSystemSessions({ agentId: 'a1', status: 'done' })
    expect(page.total).toBe(1)
    expect(page.sessions[0]?.id).toBe(session.id)
  })

  it('prunes expired and capped growth events and cleans up orphaned revisions', () => {
    const { store } = setupStore()
    const dayMs = 24 * 60 * 60 * 1000
    const now = 200 * dayMs

    const expired = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Expired',
      summary: 'Expired event',
      createdAt: now - 91 * dayMs,
      revisions: [makeTopicRevision('expired-topic')]
    })
    const cappedOut = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Capped out',
      summary: 'Over cap',
      createdAt: now - 10 * dayMs,
      revisions: [makeTopicRevision('capped-topic')]
    })
    const kept1 = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Kept 1',
      summary: 'Recent 1',
      createdAt: now - 2 * dayMs,
      revisions: [makeTopicRevision('kept-1')]
    })
    const kept2 = store.recordGrowthEvent({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Kept 2',
      summary: 'Recent 2',
      createdAt: now - 1 * dayMs,
      revisions: [makeTopicRevision('kept-2')]
    })

    const result = store.pruneRetention({ now, maxGrowthEvents: 2 })
    expect(result.deletedGrowthEvents).toBe(2)
    expect(result.deletedRevisions).toBe(2)

    expect(store.getGrowthEvent(expired.id)).toBeNull()
    expect(store.getGrowthEvent(cappedOut.id)).toBeNull()
    expect(store.getGrowthEvent(kept1.id)).not.toBeNull()
    expect(store.getGrowthEvent(kept2.id)).not.toBeNull()
    expect(store.listRevisionsForEvent(expired.id)).toEqual([])
    expect(store.listRevisionsForEvent(cappedOut.id)).toEqual([])
    expect(store.listRevisionsForEvent(kept1.id)).toHaveLength(1)
    expect(store.listRevisionsForEvent(kept2.id)).toHaveLength(1)
  })

  it('prunes whole revision batches when the per-agent limit would split an event', async () => {
    const { store } = setupStore()
    const now = 10_000_000
    const record = (agentId: string, createdAt: number, keys: string[]) =>
      store.recordGrowthEvent({
        projectId: 'p1',
        agentId,
        kind: 'distilled',
        triggerSource: 'manual',
        title: 'Revisions',
        summary: 'Memory changes',
        createdAt,
        revisions: keys.map((assetKey) => ({
          assetKind: 'memory_topic',
          assetKey,
          operation: 'create',
          beforeContent: null,
          afterContent: assetKey
        }))
      })
    const older = record('a1', now - 2, ['first', 'second'])
    const newer = record('a1', now, ['third'])
    const other = record('a2', now, ['unrelated'])

    const result = store.pruneRetention({ now, maxRevisionsPerAgent: 2 })

    expect(result.deletedGrowthEvents).toBe(0)
    expect(result.deletedRevisions).toBe(2)
    expect(store.listRevisionsForEvent(older.id)).toEqual([])
    expect(store.getGrowthEvent(older.id)?.metadata.revisionsPruned).toBe(true)
    await expect(store.revertGrowthEvent(older.id)).rejects.toThrow('no available revisions')
    expect(store.listRevisionsForEvent(newer.id)).toHaveLength(1)
    expect(store.listRevisionsForEvent(other.id)).toHaveLength(1)
  })

  it('prunes old and capped system sessions while always preserving running sessions', () => {
    const { store } = setupStore()
    const dayMs = 24 * 60 * 60 * 1000
    const now = 200 * dayMs

    const oldDone = store.createSystemSession({
      purpose: 'distillation',
      triggerSource: 'diff_correction',
      agentId: 'a1',
      engine: 'claude',
      startedAt: now - 95 * dayMs
    })
    store.updateSystemSession(oldDone.id, { status: 'done', completedAt: now - 95 * dayMs })

    const oldRunning = store.createSystemSession({
      purpose: 'distillation',
      triggerSource: 'manual',
      agentId: 'a1',
      engine: 'claude',
      startedAt: now - 95 * dayMs
    })

    const cappedError = store.createSystemSession({
      purpose: 'distillation',
      triggerSource: 'chat_correction',
      agentId: 'a1',
      engine: 'claude',
      startedAt: now - 5 * dayMs
    })
    store.updateSystemSession(cappedError.id, {
      status: 'error',
      completedAt: now - 5 * dayMs,
      errorMessage: 'boom'
    })

    const kept1 = store.createSystemSession({
      purpose: 'distillation',
      triggerSource: 'manual',
      agentId: 'a1',
      engine: 'claude',
      startedAt: now - 2 * dayMs
    })
    store.updateSystemSession(kept1.id, { status: 'done', completedAt: now - 2 * dayMs })

    const kept2 = store.createSystemSession({
      purpose: 'memory_gc',
      triggerSource: 'memory_cap',
      agentId: 'a1',
      engine: 'claude',
      startedAt: now - 1 * dayMs
    })
    store.updateSystemSession(kept2.id, { status: 'cancelled', completedAt: now - 1 * dayMs })

    const freshRunning = store.createSystemSession({
      purpose: 'distillation',
      triggerSource: 'manual',
      agentId: 'a1',
      engine: 'claude',
      startedAt: now
    })

    const result = store.pruneRetention({ now, maxSystemSessions: 2 })
    expect(result.deletedSystemSessions).toBe(2)

    expect(store.getSystemSession(oldDone.id)).toBeNull()
    expect(store.getSystemSession(cappedError.id)).toBeNull()
    expect(store.getSystemSession(oldRunning.id)?.status).toBe('running')
    expect(store.getSystemSession(freshRunning.id)?.status).toBe('running')
    expect(store.getSystemSession(kept1.id)).not.toBeNull()
    expect(store.getSystemSession(kept2.id)).not.toBeNull()
  })

  it('prunes orphaned and stale archived distillation states without dropping active or pending ones', () => {
    const { root, db, store, memoryStore } = setupStore()
    const paths = resolveCowooPaths(root)
    const repo = new ProjectRepository(db.db, paths, memoryStore)
    const dayMs = 24 * 60 * 60 * 1000
    const now = 200 * dayMs

    const project = repo.createProject({
      name: 'Billing',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const activeThread = repo.createThread({
      projectId: project.id,
      title: 'Active thread',
      workspaceMode: 'local'
    })
    const archivedStaleThread = repo.createThread({
      projectId: project.id,
      title: 'Archived stale',
      workspaceMode: 'local'
    })
    const archivedRecentThread = repo.createThread({
      projectId: project.id,
      title: 'Archived recent',
      workspaceMode: 'local'
    })
    const archivedPendingThread = repo.createThread({
      projectId: project.id,
      title: 'Archived pending',
      workspaceMode: 'local'
    })

    repo.archiveTaskThread(archivedStaleThread.id, now - 40 * dayMs)
    repo.archiveTaskThread(archivedRecentThread.id, now - 5 * dayMs)
    repo.archiveTaskThread(archivedPendingThread.id, now - 40 * dayMs)

    // 1. Orphaned thread_id (not in threads table) -> pruned even with pending signals.
    store.recordDistillationSignal({
      threadId: 'missing-thread',
      agentId: 'a1',
      reason: 'manual',
      activityAt: now - dayMs
    })

    // 2. Active thread with zero pending signals and old activity -> preserved (watermark stays).
    store.markDistilled({
      threadId: activeThread.id,
      agentId: 'a1',
      lastDistilledMessageId: 'msg-active',
      distilledAt: now - 45 * dayMs
    })

    // 3. Archived thread with zero pending signals and old activity -> pruned.
    store.markDistilled({
      threadId: archivedStaleThread.id,
      agentId: 'a1',
      lastDistilledMessageId: 'msg-stale',
      distilledAt: now - 31 * dayMs
    })

    // 4. Archived thread with zero pending signals and recent activity -> preserved.
    store.markDistilled({
      threadId: archivedRecentThread.id,
      agentId: 'a1',
      lastDistilledMessageId: 'msg-recent',
      distilledAt: now - 5 * dayMs
    })

    // 5. Archived thread with pending signals and old activity -> preserved.
    store.recordDistillationSignal({
      threadId: archivedPendingThread.id,
      agentId: 'a1',
      reason: 'diff_correction',
      activityAt: now - 40 * dayMs
    })

    const result = store.pruneRetention({ now })
    expect(result.deletedDistillationStates).toBe(2)

    expect(store.getDistillationState('missing-thread', 'a1')).toBeNull()
    expect(store.getDistillationState(archivedStaleThread.id, 'a1')).toBeNull()
    expect(store.getDistillationState(activeThread.id, 'a1')?.lastDistilledMessageId).toBe(
      'msg-active'
    )
    expect(store.getDistillationState(archivedRecentThread.id, 'a1')).not.toBeNull()
    expect(store.getDistillationState(archivedPendingThread.id, 'a1')?.pendingSignalCount).toBe(1)
  })

  it('treats absent and empty memory snapshots distinctly and archives index deletion', async () => {
    const { store, memoryStore, db } = setupStore()
    const agent = { id: 'a1', scope: 'project' as const, projectId: 'p1' }
    await memoryStore.writeTopicMemory(agent, 'empty', '')
    expect(await memoryStore.readTopicMemory(agent, 'empty')).toBe('')
    expect(await memoryStore.readTopicMemory(agent, 'absent')).toBeNull()
    const event = await store.applyAssetChanges({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Fill empty topic',
      summary: 'Fill empty topic',
      revisions: [
        {
          assetKind: 'memory_topic',
          assetKey: 'empty.md',
          operation: 'update',
          beforeContent: '',
          afterContent: 'filled'
        }
      ]
    })
    expect(await memoryStore.readTopicMemory(agent, 'empty')).toBe('filled')
    const reverted = await store.revertGrowthEvent(event.id)
    expect(reverted.status).toBe('reverted')
    expect(await memoryStore.readTopicMemory(agent, 'empty')).toBe('')

    const indexCreate = await store.applyAssetChanges({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Create index',
      summary: 'Create index',
      revisions: [
        {
          assetKind: 'memory_index',
          assetKey: 'MEMORY.md',
          operation: 'create',
          beforeContent: null,
          afterContent: 'index'
        }
      ]
    })
    expect(await memoryStore.readMemoryIndex(agent)).toBe('index')
    expect(indexCreate.metadata).toEqual({})
    await memoryStore.deleteMemoryIndex(agent)
    expect(await memoryStore.memoryEntryState(agent, 'index')).toBe('archived')
    expect(await memoryStore.restoreMemoryIndex(agent)).toBe(true)
    expect(await memoryStore.readMemoryIndex(agent)).toBe('index')
    expect(
      db.db.prepare("SELECT count(*) AS n FROM memories WHERE entry_key='index'").get()?.n
    ).toBe(1)
  })

  it('scrubs forgotten payloads from growth history and blocks forced restoration', async () => {
    const { store, memoryStore, db } = setupStore()
    const agent = { id: 'a1', scope: 'project' as const, projectId: 'p1' }
    await memoryStore.writeTopicMemory(agent, 'secret', 'v1')
    const event = await store.applyAssetChanges({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Update secret',
      summary: 'Update secret',
      revisions: [
        {
          assetKind: 'memory_topic',
          assetKey: 'secret',
          operation: 'update',
          beforeContent: 'v1',
          afterContent: 'v2'
        }
      ]
    })
    expect(await memoryStore.readTopicMemory(agent, 'secret')).toBe('v2')
    expect(await memoryStore.forgetTopicMemory(agent, 'secret')).toBe(true)
    expect(await memoryStore.readTopicMemory(agent, 'secret')).toBeNull()
    expect(await memoryStore.memoryEntryState(agent, 'secret')).toBe('forgotten')
    expect(store.listRevisionsForEvent(event.id)).toEqual([])
    expect(store.getGrowthEvent(event.id)?.metadata.revisionsPruned).toBe(true)
    const stored = JSON.stringify(db.db.prepare('SELECT * FROM agent_asset_revisions').all())
    expect(stored).not.toContain('v1')
    expect(stored).not.toContain('v2')
    await expect(store.revertGrowthEvent(event.id, { force: true })).rejects.toThrow(
      'no available revisions'
    )
    expect(await memoryStore.readTopicMemory(agent, 'secret')).toBeNull()
  })

  it('blocks forced rollback when a forgotten payload was not scrubbed through the facade', async () => {
    const { store, memoryStore, db } = setupStore()
    const agent = { id: 'a1', scope: 'project' as const, projectId: 'p1' }
    await memoryStore.writeTopicMemory(agent, 'secret', 'v1')
    const event = await store.applyAssetChanges({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Update secret',
      summary: 'Update secret',
      revisions: [
        {
          assetKind: 'memory_topic',
          assetKey: 'secret',
          operation: 'update',
          beforeContent: 'v1',
          afterContent: 'v2'
        }
      ]
    })
    const { MemoryStore } = await import('../memory/memory-store.js')
    const raw = new MemoryStore(db.db)
    const record = raw.list(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'a1' } },
      { key: 'secret', projectId: 'p1' }
    ).items[0]
    expect(record).toBeDefined()
    raw.apply(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'a1' } },
      'external-forget',
      { action: 'forget', id: record!.id, revision: record!.revision }
    )
    expect(store.listRevisionsForEvent(event.id)).toHaveLength(1)
    const result = await store.revertGrowthEvent(event.id, { force: true })
    expect(result.status).toBe('conflict')
    expect(await memoryStore.readTopicMemory(agent, 'secret')).toBeNull()
    expect(await memoryStore.memoryEntryState(agent, 'secret')).toBe('forgotten')
  })

  it('allows ordinary delete rollback while rejecting concurrent stale growth writes', async () => {
    const { store, memoryStore } = setupStore()
    const agent = { id: 'a1', scope: 'project' as const, projectId: 'p1' }
    await memoryStore.writeTopicMemory(agent, 'notes', 'base')
    const [first, second] = await Promise.allSettled([
      store.applyAssetChanges({
        projectId: 'p1',
        agentId: 'a1',
        kind: 'distilled',
        triggerSource: 'manual',
        title: 'First',
        summary: 'First',
        revisions: [
          {
            assetKind: 'memory_topic',
            assetKey: 'notes',
            operation: 'update',
            beforeContent: 'base',
            afterContent: 'first'
          }
        ]
      }),
      store.applyAssetChanges({
        projectId: 'p1',
        agentId: 'a1',
        kind: 'distilled',
        triggerSource: 'manual',
        title: 'Second',
        summary: 'Second',
        revisions: [
          {
            assetKind: 'memory_topic',
            assetKey: 'notes',
            operation: 'update',
            beforeContent: 'base',
            afterContent: 'second'
          }
        ]
      })
    ])
    expect([first.status, second.status].toSorted()).toEqual(['fulfilled', 'rejected'])
    const appliedContent = first.status === 'fulfilled' ? 'first' : 'second'
    expect(await memoryStore.readTopicMemory(agent, 'notes')).toBe(appliedContent)

    const deleted = await store.applyAssetChanges({
      projectId: 'p1',
      agentId: 'a1',
      kind: 'distilled',
      triggerSource: 'manual',
      title: 'Delete notes',
      summary: 'Delete notes',
      revisions: [
        {
          assetKind: 'memory_topic',
          assetKey: 'notes',
          operation: 'delete',
          beforeContent: appliedContent,
          afterContent: null
        }
      ]
    })
    expect(await memoryStore.readTopicMemory(agent, 'notes')).toBeNull()
    expect(await memoryStore.memoryEntryState(agent, 'notes')).toBe('archived')
    const reverted = await store.revertGrowthEvent(deleted.id)
    expect(reverted.status).toBe('reverted')
    expect(await memoryStore.readTopicMemory(agent, 'notes')).toBe(appliedContent)
  })

  it('rejects the reserved index key in memory topic growth lookups and writes', async () => {
    const { store, memoryStore } = setupStore()
    const agent = { id: 'a1', scope: 'project' as const, projectId: 'p1' }
    await memoryStore.writeMemoryIndex(agent, 'index original')
    for (const key of ['index', ' INDEX ', 'index.md']) {
      await expect(
        store.applyAssetChanges({
          projectId: 'p1',
          agentId: 'a1',
          kind: 'distilled',
          triggerSource: 'manual',
          title: 'Invalid topic',
          summary: 'Invalid topic',
          revisions: [
            {
              assetKind: 'memory_topic',
              assetKey: key,
              operation: 'update',
              beforeContent: 'index original',
              afterContent: 'topic overwrite'
            }
          ]
        })
      ).rejects.toThrow(/Invalid memory topic name/)
    }
    expect(await memoryStore.readMemoryIndex(agent)).toBe('index original')
  })
})
