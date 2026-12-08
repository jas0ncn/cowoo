import { mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerProjectLifecycleRoutes } from './project-lifecycle-routes.js'

it('archives and restores the roster and history, then deletes only project records', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-project-lifecycle-'))
  const db = new CowooDatabase(':memory:')
  try {
    const paths = resolveCowooPaths(join(root, 'cowoo'))
    const repository = new ProjectRepository(db.db, paths)
    const folder = join(root, 'repo')
    mkdirSync(folder)
    writeFileSync(join(folder, 'source.ts'), 'export {}')
    const { project, manager, thread } = repository.createProjectWithManager({
      name: 'Demo',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const global = repository.createAgent({
      scope: 'global',
      name: 'Reviewer',
      engine: 'claude',
      model: null,
      config: {}
    })
    db.db.prepare('INSERT INTO project_global_agents VALUES (?, ?, 0)').run(project.id, global.id)
    const url = `/api/projects/${project.id}`
    const app = new Hono()
    registerProjectLifecycleRoutes(
      app,
      db.db,
      repository,
      { listThreadQueue: () => [] },
      undefined,
      paths
    )
    app.patch('/api/projects/:id', (c) => c.json({ ok: true }))
    app.post('/api/threads/:id/messages', (c) => c.json({ ok: true }))
    const post = (path: string) => app.request(path, { method: 'POST' })
    db.db.prepare("UPDATE messages SET status = 'streaming' WHERE thread_id = ?").run(thread.id)
    expect((await post(`${url}/archive`)).status).toBe(409)
    expect((await app.request(url, { method: 'DELETE' })).status).toBe(409)
    db.db.prepare("UPDATE messages SET status = 'done' WHERE thread_id = ?").run(thread.id)
    expect((await post(`${url}/archive`)).status).toBe(200)
    expect(repository.listProjects()).toEqual([])
    expect(await (await app.request('/api/settings/archived-projects')).json()).toMatchObject({
      projects: [{ id: project.id }]
    })
    expect((await app.request(url, { method: 'PATCH' })).status).toBe(409)
    expect((await post(`/api/threads/${thread.id}/messages`)).status).toBe(409)
    expect((await post(`${url}/restore`)).status).toBe(200)
    expect(repository.listProjects()).toEqual([project])
    expect(repository.getThreadById(thread.id)).toEqual(thread)
    expect((await app.request(url, { method: 'DELETE' })).status).toBe(200)
    expect(repository.getThreadById(thread.id)).toBeNull()
    expect(repository.getAgentById(manager.id)).toBeNull()
    expect(repository.getAgentById(global.id)).toEqual(global)
    expect(existsSync(join(folder, 'source.ts'))).toBe(true)
    expect(repository.listProjects(true)).toEqual([])
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
