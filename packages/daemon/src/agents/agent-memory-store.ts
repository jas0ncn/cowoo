import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import type { Agent } from '@cowoo/shared'
import { agentRootDir, type CowooPaths } from '../paths/cowoo-paths.js'

export const TOPIC_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/
type MemoryAgent = Pick<Agent, 'id' | 'scope' | 'projectId'>

function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  return null
}

async function writeMemoryFile(file: string, content: string): Promise<void> {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true })
  const temporary = join(dir, `.memory-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

export class AgentMemoryStore {
  constructor(private readonly paths: CowooPaths) {}

  private agentDir(agent: MemoryAgent): string {
    return agentRootDir(this.paths, agent.scope, agent.id, agent.projectId)
  }

  private resolveAgentMemoryDir(agent: MemoryAgent): string {
    return join(this.agentDir(agent), 'memory')
  }

  private resolveTopicFile(agent: MemoryAgent, topic: string): string {
    const normalized = topic.trim().toLowerCase()
    if (!TOPIC_SLUG_PATTERN.test(normalized)) {
      throw new Error(`Invalid memory topic name: ${topic}`)
    }
    const memoryDir = this.resolveAgentMemoryDir(agent)
    const targetPath = resolve(memoryDir, `${normalized}.md`)
    const rel = relative(memoryDir, targetPath)
    if (rel.startsWith('..') || rel.includes('/') || rel.includes('\\')) {
      throw new Error(`Memory path escapes agent sandbox: ${topic}`)
    }
    return targetPath
  }

  initializeIdentity(agent: MemoryAgent, content: string): void {
    // New identities must exist before the synchronous agent creation transaction commits.
    const dir = this.agentDir(agent)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'IDENTITY.md'), content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  }

  async readIdentity(agent: MemoryAgent): Promise<string> {
    return (await this.readIdentitySnapshot(agent)) ?? ''
  }

  async readIdentitySnapshot(agent: MemoryAgent): Promise<string | null> {
    const file = await identityFile(this.agentDir(agent))
    return readFile(file, 'utf8').catch(ignoreMissing)
  }

  async writeIdentity(agent: MemoryAgent, content: string): Promise<void> {
    await writeMemoryFile(await identityFile(this.agentDir(agent)), content)
  }

  async readMemoryIndex(agent: MemoryAgent): Promise<string> {
    return (await this.readMemoryIndexSnapshot(agent)) ?? ''
  }

  async readMemoryIndexSnapshot(agent: MemoryAgent): Promise<string | null> {
    const file = join(this.resolveAgentMemoryDir(agent), 'MEMORY.md')
    return readFile(file, 'utf8').catch(ignoreMissing)
  }

  async writeMemoryIndex(agent: MemoryAgent, content: string): Promise<void> {
    await writeMemoryFile(join(this.resolveAgentMemoryDir(agent), 'MEMORY.md'), content)
  }

  async writeTopicMemory(agent: MemoryAgent, topic: string, content: string): Promise<void> {
    await writeMemoryFile(this.resolveTopicFile(agent, topic), content)
  }

  async readTopicMemory(agent: MemoryAgent, topic: string): Promise<string | null> {
    return readFile(this.resolveTopicFile(agent, topic), 'utf8').catch(ignoreMissing)
  }

  async listTopics(agent: MemoryAgent): Promise<string[]> {
    const names = await readdir(this.resolveAgentMemoryDir(agent)).catch(ignoreMissing)
    return (names ?? [])
      .filter((name) => name.endsWith('.md') && name !== 'MEMORY.md')
      .map((name) => name.slice(0, -3))
      .toSorted()
  }

  async deleteTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    const result = await unlink(this.resolveTopicFile(agent, topic)).catch(ignoreMissing)
    return result !== null
  }
}

async function identityFile(dir: string): Promise<string> {
  const file = join(dir, 'IDENTITY.md')
  // Directory entries preserve the actual spelling on case-insensitive volumes.
  const names = await readdir(dir).catch(ignoreMissing)
  if (names?.includes('identity.md') && !names.includes('IDENTITY.md')) {
    await rename(join(dir, 'identity.md'), file).catch(ignoreMissing)
  }
  return file
}
