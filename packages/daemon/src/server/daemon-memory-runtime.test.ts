import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { resolveCowooPaths, userProfileDir } from '../paths/cowoo-paths.js'
import { prepareMemoryRuntime } from './daemon-memory-runtime.js'

it('keeps owner imports private and never resurrects a forgotten Agent topic on restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-cutover-'))
  const paths = resolveCowooPaths(root)
  const agent = { id: 'sample', scope: 'global', projectId: null } as const
  const source = join(paths.globalAgentsDir, agent.id, 'memory')
  let database = new CowooDatabase(paths.dbFile)
  try {
    await mkdir(source, { recursive: true })
    await mkdir(userProfileDir(paths), { recursive: true })
    await writeFile(join(source, 'decisions.md'), 'Use stable IDs')
    await writeFile(join(userProfileDir(paths), 'USER.md'), '- Review plans on Friday')
    database.db.exec(
      "INSERT INTO agents(id,scope,project_id,name,engine,transport,created_at,updated_at) VALUES('sample','global',NULL,'Sample','codex','codex-app-server',1,1)"
    )
    const runtime = await prepareMemoryRuntime(database.db, paths)
    expect(runtime.importReport).toEqual({ ownerImportFailed: false, failures: [] })
    expect(runtime.observations.suggestions(10, 0).items).toMatchObject([
      { content: 'Review plans on Friday', status: 'candidate' }
    ])
    expect(runtime.memoryReader.list({ role: 'woo' }).items).toEqual([])
    const candidate = runtime.observations.suggestions(10, 0).items[0]!
    runtime.learning.decide('confirm', {
      id: candidate.id,
      revision: candidate.revision,
      operationId: 'confirm'
    })
    expect(await runtime.memoryStore.readTopicMemory(agent, 'decisions')).toBe('Use stable IDs')
    await runtime.memoryStore.forgetTopicMemory(agent, 'decisions')
    await runtime.memoryStore.writeMemoryIndex(agent, 'A new private index')
    database.close()
    database = new CowooDatabase(paths.dbFile)
    const next = await prepareMemoryRuntime(database.db, paths)
    expect(next.observations.suggestions(10, 0).items).toEqual([])
    expect(next.memoryReader.list({ role: 'woo' }).items).toMatchObject([
      { id: candidate.id, content: 'Review plans on Friday' }
    ])
    expect(await next.memoryStore.readTopicMemory(agent, 'decisions')).toBeNull()
    expect(await next.memoryStore.readMemoryIndex(agent)).toBe('A new private index')
    expect(await readFile(join(source, 'decisions.md'), 'utf8')).toBe('Use stable IDs')
    await expect(readFile(join(source, 'MEMORY.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    database.close()
    await rm(root, { recursive: true, force: true })
  }
})
