import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Agent } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { ProjectRepository } from '../db/project-repository.js'
import { startDaemonServer } from './daemon-http-server.js'

it('lists global, project and archived agents through the authenticated directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-agent-directory-'))
  const mount = join(root, 'repo')
  mkdirSync(mount)
  const daemon = await startDaemonServer({ cowooHome: join(root, 'cowoo') })
  try {
    const db = new DatabaseSync(daemon.paths.dbFile)
    const repo = new ProjectRepository(db, daemon.paths, new AgentMemoryStore(daemon.paths))
    const { project, manager } = repo.createProjectWithManager(
      { name: 'Directory', repoPaths: [mount], defaultWorkspaceMode: 'local' },
      'claude'
    )
    const config = { engine: 'claude' as const, model: null, config: {} }
    const global = repo.createAgent({ ...config, name: 'Global', scope: 'global' })
    const archived = repo.createAgent({
      ...config,
      name: 'Archived',
      scope: 'project',
      projectId: project.id
    })
    db.prepare('UPDATE agents SET archived_at = ? WHERE id = ?').run(Date.now(), archived.id)
    db.close()

    const url = `http://${daemon.host}:${daemon.port}/api/agents`
    const auth = { headers: { Authorization: `Bearer ${daemon.token}` } }
    expect((await fetch(url)).status).toBe(401)
    const response = await fetch(url, auth)
    expect(response.status).toBe(200)
    const { agents } = (await response.json()) as { agents: Agent[] }
    expect(agents[0]?.id).toBe(global.id)
    expect(agents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: manager.id, projectId: project.id }),
        expect.objectContaining({ id: archived.id, archivedAt: expect.any(Number) })
      ])
    )

    const avatar = { shape: 'pyramid', tone: 0 }
    const update = await fetch(`${url}/${manager.id}`, {
      method: 'PATCH',
      headers: { ...auth.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar })
    })
    expect(update.status).toBe(200)

    const active = await fetch(`${url}?includeArchived=false`, auth)
    const payload = (await active.json()) as { agents: Agent[] }
    expect(active.ok).toBe(true)
    expect(payload.agents.find((agent) => agent.id === manager.id)?.config.avatar).toEqual(avatar)
    expect(payload.agents.map((agent) => agent.id)).toContain(manager.id)
    expect(payload.agents.map((agent) => agent.id)).not.toContain(archived.id)
  } finally {
    await daemon.close()
    rmSync(root, { recursive: true, force: true })
  }
})
