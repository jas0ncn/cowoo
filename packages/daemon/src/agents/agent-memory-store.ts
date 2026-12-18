import { randomUUID } from 'node:crypto'
import { constants, lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import type { Agent } from '@cowoo/shared'
import { agentRootDir, type CowooPaths } from '../paths/cowoo-paths.js'

export const TOPIC_SLUG_PATTERN = /^(?!memory$)[a-z0-9][a-z0-9_-]{0,63}$/
type MemoryAgent = Pick<Agent, 'id' | 'scope' | 'projectId'>

function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  return null
}

async function readMemoryFile(file: string): Promise<string | null> {
  const info = await lstat(file).catch(ignoreMissing)
  if (!info) return null
  if (!info.isFile() || info.nlink !== 1) throw new Error('Unsafe agent memory file')
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await open(file, flags).catch(ignoreMissing)
  if (!handle) return null
  try {
    const opened = await handle.stat()
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.dev !== info.dev ||
      opened.ino !== info.ino
    ) {
      throw new Error('Agent memory file changed during open')
    }
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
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
    for (const id of [agent.id, agent.projectId]) {
      if (id !== null && (!id || id === '.' || id === '..' || /[\\/:\0]/.test(id))) {
        throw new Error('Invalid agent or project id')
      }
    }
    return agentRootDir(this.paths, agent.scope, agent.id, agent.projectId)
  }

  private *directories(dir: string): Generator<string> {
    let current = this.paths.rootDir
    for (const segment of relative(current, dir).split(sep)) {
      current = join(current, segment)
      yield current
    }
  }

  private async checkedDir(agent: MemoryAgent, memory = false): Promise<string> {
    const dir = memory ? join(this.agentDir(agent), 'memory') : this.agentDir(agent)
    for (const path of this.directories(dir)) {
      const info = await lstat(path).catch(ignoreMissing)
      if (!info) break
      if (!info.isDirectory()) throw new Error('Unsafe agent directory')
    }
    return dir
  }

  private async resolveTopicFile(agent: MemoryAgent, topic: string): Promise<string> {
    const normalized = topic.trim().toLowerCase()
    if (!TOPIC_SLUG_PATTERN.test(normalized)) {
      throw new Error(`Invalid memory topic name: ${topic}`)
    }
    return join(await this.checkedDir(agent, true), `${normalized}.md`)
  }

  initializeIdentity(agent: MemoryAgent, content: string): void {
    // New identities must exist before the synchronous agent creation transaction commits.
    const dir = this.agentDir(agent)
    for (const path of this.directories(dir)) {
      const info = lstatSync(path, { throwIfNoEntry: false })
      if (!info) break
      if (!info.isDirectory()) throw new Error('Unsafe agent directory')
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'IDENTITY.md'), content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
  }

  async readIdentity(agent: MemoryAgent): Promise<string> {
    return (await this.readIdentitySnapshot(agent)) ?? ''
  }

  async readIdentitySnapshot(agent: MemoryAgent): Promise<string | null> {
    const file = await identityFile(await this.checkedDir(agent))
    return readMemoryFile(file)
  }

  async writeIdentity(agent: MemoryAgent, content: string): Promise<void> {
    await writeMemoryFile(await identityFile(await this.checkedDir(agent)), content)
  }

  async readMemoryIndex(agent: MemoryAgent): Promise<string> {
    return (await this.readMemoryIndexSnapshot(agent)) ?? ''
  }

  async readMemoryIndexSnapshot(agent: MemoryAgent): Promise<string | null> {
    const file = join(await this.checkedDir(agent, true), 'MEMORY.md')
    return readMemoryFile(file)
  }

  async writeMemoryIndex(agent: MemoryAgent, content: string): Promise<void> {
    await writeMemoryFile(join(await this.checkedDir(agent, true), 'MEMORY.md'), content)
  }

  async writeTopicMemory(agent: MemoryAgent, topic: string, content: string): Promise<void> {
    await writeMemoryFile(await this.resolveTopicFile(agent, topic), content)
  }

  async readTopicMemory(agent: MemoryAgent, topic: string): Promise<string | null> {
    return readMemoryFile(await this.resolveTopicFile(agent, topic))
  }

  async listTopics(agent: MemoryAgent): Promise<string[]> {
    const names = await readdir(await this.checkedDir(agent, true), { withFileTypes: true }).catch(
      ignoreMissing
    )
    return (names ?? [])
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => entry.name.slice(0, -3))
      .filter((topic) => TOPIC_SLUG_PATTERN.test(topic))
      .toSorted()
  }

  async deleteTopicMemory(agent: MemoryAgent, topic: string): Promise<boolean> {
    const result = await unlink(await this.resolveTopicFile(agent, topic)).catch(ignoreMissing)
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
