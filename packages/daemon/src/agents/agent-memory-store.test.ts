import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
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

  it('rejects linked agent and memory directories and skips linked topics', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-links-'))
    tempDirs.push(root)
    const paths = resolveCowooPaths(root)
    const store = new AgentMemoryStore(paths)
    const agent = { id: 'a', scope: 'global' as const, projectId: null }
    const other = { ...agent, id: 'b' }
    await store.writeTopicMemory(other, 'notes', 'private')
    const otherDir = join(paths.globalAgentsDir, other.id)
    const dir = join(paths.globalAgentsDir, agent.id)
    mkdirSync(dir)
    const memory = join(dir, 'memory')
    symlinkSync(join(otherDir, 'memory'), memory, 'junction')
    await expect(store.readTopicMemory(agent, 'notes')).rejects.toThrow()
    await expect(store.writeTopicMemory(agent, 'notes', 'changed')).rejects.toThrow()
    await expect(store.deleteTopicMemory(agent, 'notes')).rejects.toThrow()
    await expect(store.listTopics(agent)).rejects.toThrow()
    expect(await store.readTopicMemory(other, 'notes')).toBe('private')
    symlinkSync(otherDir, join(paths.globalAgentsDir, 'alias'), 'junction')
    await expect(store.writeIdentity({ ...agent, id: 'alias' }, 'changed')).rejects.toThrow()
    if (process.platform !== 'win32') {
      symlinkSync(join(otherDir, 'memory', 'notes.md'), join(otherDir, 'memory', 'link.md'))
      await expect(store.readTopicMemory(other, 'link')).rejects.toThrow()
      expect(await store.listTopics(other)).toEqual(['notes'])
      linkSync(join(otherDir, 'memory', 'notes.md'), join(otherDir, 'IDENTITY.md'))
      await expect(store.readIdentity(other)).rejects.toThrow()
    }
  })

  it('protects the index on case-insensitive filesystems and validates agent ids', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-index-'))
    tempDirs.push(root)
    const store = new AgentMemoryStore(resolveCowooPaths(root))
    const agent = { id: 'a', scope: 'global' as const, projectId: null }
    await store.writeMemoryIndex(agent, 'index')
    await expect(store.writeTopicMemory(agent, 'Memory', 'changed')).rejects.toThrow()
    await expect(store.readIdentity({ ...agent, id: '../b' })).rejects.toThrow()
    expect(await store.readMemoryIndex(agent)).toBe('index')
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
