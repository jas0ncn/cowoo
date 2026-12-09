import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentMemoryStore } from '../memory/agent-memory-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { CowooDatabase } from './cowoo-database.js'
import { createManagedAgents } from './project-agent-store.js'
import { reorderProjectAgents } from './project-agent-order-store.js'
import { ProjectRepository } from './project-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function setupHarness(dbFile?: string) {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-agent-order-'))
  tempDirs.push(root)
  const paths = resolveCowooPaths(join(root, 'cowoo'))
  const database = new CowooDatabase(dbFile ?? ':memory:')
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(database.db, paths, memoryStore)
  const makeRepo = (name: string) => {
    const dir = join(root, name)
    mkdirSync(dir, { recursive: true })
    return dir
  }
  return { root, paths, database, memoryStore, repository, makeRepo }
}

describe('project agent ordering store', () => {
  it('migrates v26 lazily and preserves default scope + name ordering on untouched projects', () => {
    const { database, repository, makeRepo } = setupHarness()
    try {
      const migrated = database.db
        .prepare('SELECT 1 FROM schema_migrations WHERE version = 26')
        .get()
      expect(migrated).toBeTruthy()
      const rowCount = database.db
        .prepare('SELECT COUNT(*) AS count FROM project_agent_orders')
        .get() as { count: number }
      expect(rowCount.count).toBe(0)

      const { project, manager } = repository.createProjectWithManager({
        name: 'Alpha',
        repoPaths: [makeRepo('alpha')],
        defaultWorkspaceMode: 'local'
      })
      const qa = repository.createAgent({
        scope: 'project',
        projectId: project.id,
        name: 'QA',
        engine: 'claude',
        model: null,
        config: {}
      })
      const architect = repository.createAgent({
        scope: 'project',
        projectId: project.id,
        name: 'Architect',
        engine: 'claude',
        model: null,
        config: {}
      })
      const globalAgent = repository.createAgent({
        scope: 'global',
        projectId: null,
        name: 'Auditor',
        engine: 'claude',
        model: null,
        config: {}
      })
      database.db
        .prepare('INSERT INTO project_global_agents VALUES (?, ?, ?)')
        .run(project.id, globalAgent.id, Date.now())

      const ordered = repository.listProjectAgents(project.id)
      expect(ordered.map((a) => a.id)).toEqual([manager.id, architect.id, qa.id, globalAgent.id])
    } finally {
      database.close()
    }
  })

  it('persists custom order across DB reopen without mutating managerAgentId or scope', () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-agent-order-reopen-'))
    tempDirs.push(root)
    const dbFile = join(root, 'cowoo.db')
    const paths = resolveCowooPaths(join(root, 'cowoo'))
    const repoDir = join(root, 'repo')
    mkdirSync(repoDir, { recursive: true })

    let projectId = ''
    let managerId = ''
    let uiId = ''
    let devId = ''

    const firstDb = new CowooDatabase(dbFile)
    try {
      const repo = new ProjectRepository(firstDb.db, paths)
      const created = repo.createProjectWithManager({
        name: 'Cowoo',
        repoPaths: [repoDir],
        defaultWorkspaceMode: 'local'
      })
      projectId = created.project.id
      managerId = created.manager.id
      uiId = repo.createAgent({
        scope: 'project',
        projectId,
        name: 'UI',
        engine: 'claude',
        model: null,
        config: {}
      }).id
      devId = repo.createAgent({
        scope: 'project',
        projectId,
        name: 'Developer',
        engine: 'claude',
        model: null,
        config: {}
      }).id

      const res = reorderProjectAgents(firstDb.db, projectId, [uiId, devId, managerId])
      expect('error' in res).toBe(false)
      if (!('error' in res)) {
        expect(res.agentIds).toEqual([uiId, devId, managerId])
      }
    } finally {
      firstDb.close()
    }

    const reopened = new CowooDatabase(dbFile)
    try {
      const repo = new ProjectRepository(reopened.db, paths)
      const project = repo.getProjectById(projectId)
      const agents = repo.listProjectAgents(projectId)
      expect(agents.map((a) => a.id)).toEqual([uiId, devId, managerId])
      expect(project?.managerAgentId).toBe(managerId)
      expect(agents.find((a) => a.id === managerId)?.scope).toBe('builtin')
    } finally {
      reopened.close()
    }
  })

  it('isolates shared global agent ordering independently across projects', () => {
    const { database, repository, makeRepo } = setupHarness()
    try {
      const a = repository.createProjectWithManager({
        name: 'ProjA',
        repoPaths: [makeRepo('proj-a')],
        defaultWorkspaceMode: 'local'
      })
      const b = repository.createProjectWithManager({
        name: 'ProjB',
        repoPaths: [makeRepo('proj-b')],
        defaultWorkspaceMode: 'local'
      })
      const shared = repository.createAgent({
        scope: 'global',
        projectId: null,
        name: 'SharedReviewer',
        engine: 'claude',
        model: null,
        config: {}
      })
      database.db
        .prepare('INSERT INTO project_global_agents VALUES (?, ?, ?)')
        .run(a.project.id, shared.id, Date.now())
      database.db
        .prepare('INSERT INTO project_global_agents VALUES (?, ?, ?)')
        .run(b.project.id, shared.id, Date.now())

      reorderProjectAgents(database.db, a.project.id, [shared.id, a.manager.id])
      reorderProjectAgents(database.db, b.project.id, [b.manager.id, shared.id])

      expect(repository.listProjectAgents(a.project.id).map((x) => x.id)).toEqual([
        shared.id,
        a.manager.id
      ])
      expect(repository.listProjectAgents(b.project.id).map((x) => x.id)).toEqual([
        b.manager.id,
        shared.id
      ])
    } finally {
      database.close()
    }
  })

  it('appends single created, MCP batch created, and restored agents to tail; preserves order on archive', () => {
    const { database, repository, memoryStore, paths, makeRepo } = setupHarness()
    try {
      const { project, manager } = repository.createProjectWithManager({
        name: 'Flow',
        repoPaths: [makeRepo('flow')],
        defaultWorkspaceMode: 'local'
      })
      const pm = repository.createAgent({
        scope: 'project',
        projectId: project.id,
        name: 'PM',
        engine: 'claude',
        model: null,
        config: {}
      })
      const dev = repository.createAgent({
        scope: 'project',
        projectId: project.id,
        name: 'Developer',
        engine: 'claude',
        model: null,
        config: {}
      })
      reorderProjectAgents(database.db, project.id, [pm.id, manager.id, dev.id])

      const qa = repository.createAgent({
        scope: 'project',
        projectId: project.id,
        name: 'QA',
        engine: 'claude',
        model: null,
        config: {}
      })
      expect(repository.listProjectAgents(project.id).map((x) => x.id)).toEqual([
        pm.id,
        manager.id,
        dev.id,
        qa.id
      ])

      const batch = createManagedAgents(database.db, paths, memoryStore, project.id, manager, [
        { name: 'Zeta', model: null, scope_summary: 'Z', identity_md: '# Zeta' },
        { name: 'Alpha', model: null, scope_summary: 'A', identity_md: '# Alpha' }
      ])
      expect(repository.listProjectAgents(project.id).map((x) => x.id)).toEqual([
        pm.id,
        manager.id,
        dev.id,
        qa.id,
        batch[0]!.id,
        batch[1]!.id
      ])

      const archived = repository.setAgentArchived(dev.id, true)
      expect('error' in archived).toBe(false)
      expect(repository.listProjectAgents(project.id).map((x) => x.id)).toEqual([
        pm.id,
        manager.id,
        qa.id,
        batch[0]!.id,
        batch[1]!.id
      ])

      const restored = repository.setAgentArchived(dev.id, false)
      expect('error' in restored).toBe(false)
      expect(repository.listProjectAgents(project.id).map((x) => x.id)).toEqual([
        pm.id,
        manager.id,
        qa.id,
        batch[0]!.id,
        batch[1]!.id,
        dev.id
      ])
    } finally {
      database.close()
    }
  })

  it('handles unranked fallback, concurrent normalization, foreign IDs, and project delete cascade', () => {
    const { database, repository, makeRepo } = setupHarness()
    try {
      const a = repository.createProjectWithManager({
        name: 'Main',
        repoPaths: [makeRepo('main')],
        defaultWorkspaceMode: 'local'
      })
      const b = repository.createProjectWithManager({
        name: 'Other',
        repoPaths: [makeRepo('other')],
        defaultWorkspaceMode: 'local'
      })
      const first = repository.createAgent({
        scope: 'project',
        projectId: a.project.id,
        name: 'First',
        engine: 'claude',
        model: null,
        config: {}
      })
      const second = repository.createAgent({
        scope: 'project',
        projectId: a.project.id,
        name: 'Second',
        engine: 'claude',
        model: null,
        config: {}
      })
      reorderProjectAgents(database.db, a.project.id, [second.id, first.id, a.manager.id])

      // Direct global link without explicit order row falls deterministically after ranked items.
      const unrankedGlobal = repository.createAgent({
        scope: 'global',
        projectId: null,
        name: 'AAAUnranked',
        engine: 'claude',
        model: null,
        config: {}
      })
      database.db
        .prepare('INSERT INTO project_global_agents VALUES (?, ?, ?)')
        .run(a.project.id, unrankedGlobal.id, Date.now())
      expect(repository.listProjectAgents(a.project.id).map((x) => x.id)).toEqual([
        second.id,
        first.id,
        a.manager.id,
        unrankedGlobal.id
      ])

      // Rejects foreign project agent ID.
      expect(reorderProjectAgents(database.db, a.project.id, [second.id, b.manager.id])).toEqual({
        error: 'invalid_agent'
      })

      // Rejects missing project.
      expect(reorderProjectAgents(database.db, 'missing-project', [second.id])).toEqual({
        error: 'not_found'
      })

      // Concurrent archive + create normalization: drops archived member, appends omitted active member.
      repository.setAgentArchived(first.id, true)
      const normalized = reorderProjectAgents(database.db, a.project.id, [
        first.id,
        a.manager.id,
        second.id
      ])
      expect('error' in normalized).toBe(false)
      if (!('error' in normalized)) {
        expect(normalized.agentIds).toEqual([a.manager.id, second.id, unrankedGlobal.id])
      }

      // Project delete cascades order rows.
      database.db.prepare('DELETE FROM projects WHERE id = ?').run(a.project.id)
      const remaining = database.db
        .prepare('SELECT COUNT(*) AS count FROM project_agent_orders WHERE project_id = ?')
        .get(a.project.id) as { count: number }
      expect(remaining.count).toBe(0)
    } finally {
      database.close()
    }
  })
})
