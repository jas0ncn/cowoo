import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentRootDir, resolveCowooPaths } from '../paths/cowoo-paths.js'
import { AgentMemoryStore } from './agent-memory-store.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('AgentMemoryStore', () => {
  it('preserves legacy identity content under the canonical filename', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-identity-test-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(root)
    const store = new AgentMemoryStore(paths)
    const agent = { id: 'agent', scope: 'project' as const, projectId: 'project' }
    const dir = agentRootDir(paths, agent.scope, agent.id, agent.projectId)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'identity.md'), 'legacy')
    expect(await store.readIdentity(agent)).toBe('legacy')
    await store.writeIdentity(agent, 'updated')
    expect(readdirSync(dir)).toEqual(['IDENTITY.md'])
    expect(await store.readIdentity(agent)).toBe('updated')
  })

  it('isolates memory per agent and rejects path traversal topic names', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-test-'))
    tempDirs.push(root)
    const store = new AgentMemoryStore(resolveCowooPaths(root))

    const feAgent = { id: 'fe', scope: 'project' as const, projectId: 'p1' }
    const beAgent = { id: 'be', scope: 'project' as const, projectId: 'p1' }

    await store.writeTopicMemory(feAgent, 'routing', 'Uses React Router')
    expect(await store.readTopicMemory(feAgent, 'routing')).toBe('Uses React Router')
    expect(await store.readTopicMemory(beAgent, 'routing')).toBeNull()
    expect(await store.listTopics(feAgent)).toEqual(['routing'])

    await expect(store.writeTopicMemory(feAgent, '../be/routing', 'evil')).rejects.toThrow()
    await expect(store.readTopicMemory(feAgent, '../../etc/passwd')).rejects.toThrow()
  })
})
