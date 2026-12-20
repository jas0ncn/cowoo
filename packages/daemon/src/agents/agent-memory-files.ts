import { randomUUID } from 'node:crypto'
import { constants, lstatSync, mkdirSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, open, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { agentRootDir } from '../paths/cowoo-paths.js'
import {
  MEMORY_INDEX_ASSET_KEY,
  TOPIC_SLUG_PATTERN,
  normalizeTopicKey,
  type MemoryAgent
} from './agent-memory-keys.js'

export class UnsafeAgentMemoryError extends Error {}

export class AgentMemoryFileTooLargeError extends Error {}

export const AGENT_MEMORY_MAX_FILE_BYTES = 3_000_000

export function ignoreMissing(error: unknown): null {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    throw error
  }
  return null
}

function* cowooPathChain(rootDir: string, dir: string): Generator<string> {
  let current = rootDir
  for (const segment of relative(current, dir).split(sep)) {
    current = join(current, segment)
    yield current
  }
}

export function resolveAgentMemoryRoot(paths: CowooPaths, agent: MemoryAgent): string {
  for (const id of [agent.id, agent.projectId]) {
    if (id !== null && (!id || id === '.' || id === '..' || /[\\/:\0]/.test(id))) {
      throw new Error('Invalid agent or project id')
    }
  }
  return agentRootDir(paths, agent.scope, agent.id, agent.projectId)
}

export async function resolveSafeAgentMemoryDir(
  paths: CowooPaths,
  agent: MemoryAgent,
  memory = false
): Promise<string> {
  const dir = join(resolveAgentMemoryRoot(paths, agent), memory ? 'memory' : '')
  for (const path of cowooPathChain(paths.rootDir, dir)) {
    const info = await lstat(path).catch(ignoreMissing)
    if (!info) {
      break
    }
    if (!info.isDirectory()) {
      throw new UnsafeAgentMemoryError('Unsafe agent directory')
    }
  }
  return dir
}

export function initializeIdentityFile(
  paths: CowooPaths,
  agent: MemoryAgent,
  content: string
): void {
  // New identities must exist before the synchronous agent creation transaction commits.
  const dir = resolveAgentMemoryRoot(paths, agent)
  for (const path of cowooPathChain(paths.rootDir, dir)) {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) {
      break
    }
    if (!info.isDirectory()) {
      throw new UnsafeAgentMemoryError('Unsafe agent directory')
    }
  }

  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'IDENTITY.md'), content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
}

export async function readSafeAgentMemoryFile(
  file: string,
  options: { readonly maxBytes?: number } = {}
): Promise<string | null> {
  const requestedMax = options.maxBytes ?? AGENT_MEMORY_MAX_FILE_BYTES
  const maxBytes = Number.isFinite(requestedMax)
    ? Math.max(0, Math.floor(requestedMax))
    : AGENT_MEMORY_MAX_FILE_BYTES
  const info = await lstat(file).catch(ignoreMissing)
  if (!info) {
    return null
  }
  if (!info.isFile() || info.nlink !== 1) {
    throw new UnsafeAgentMemoryError('Unsafe agent memory file')
  }
  if (info.size > maxBytes) {
    throw new AgentMemoryFileTooLargeError('Agent memory file exceeds size limit')
  }

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await open(file, flags).catch(ignoreMissing)
  if (!handle) {
    return null
  }

  try {
    const opened = await handle.stat()
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      opened.dev !== info.dev ||
      opened.ino !== info.ino
    ) {
      throw new UnsafeAgentMemoryError('Agent memory file changed during open')
    }
    if (opened.size > maxBytes) {
      throw new AgentMemoryFileTooLargeError('Agent memory file exceeds size limit')
    }

    const chunks: Buffer[] = []
    let totalBytes = 0
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1))
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) {
        break
      }
      totalBytes += bytesRead
      if (totalBytes > maxBytes) {
        throw new AgentMemoryFileTooLargeError('Agent memory file exceeds size limit')
      }
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)))
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8')
  } finally {
    await handle.close()
  }
}

export async function writeSafeAgentMemoryFile(file: string, content: string): Promise<void> {
  const dir = dirname(file)
  const temporary = join(dir, `.memory-${randomUUID()}.tmp`)
  await mkdir(dir, { recursive: true })

  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function identityFile(dir: string): Promise<string> {
  const file = join(dir, 'IDENTITY.md')
  // Directory entries preserve the actual spelling on case-insensitive volumes.
  const names = await readdir(dir).catch(ignoreMissing)
  if (names?.includes('identity.md') && !names.includes('IDENTITY.md')) {
    await rename(join(dir, 'identity.md'), file).catch(ignoreMissing)
  }
  return file
}

async function safeTopicFile(
  paths: CowooPaths,
  agent: MemoryAgent,
  topic: string
): Promise<string> {
  const normalized = normalizeTopicKey(topic)
  const dir = await resolveSafeAgentMemoryDir(paths, agent, true)
  return join(dir, `${normalized}.md`)
}

export async function readLegacyMemoryIndexSnapshot(
  paths: CowooPaths,
  agent: MemoryAgent
): Promise<string | null> {
  const dir = await resolveSafeAgentMemoryDir(paths, agent, true)
  return readSafeAgentMemoryFile(join(dir, MEMORY_INDEX_ASSET_KEY))
}

export async function writeLegacyMemoryIndex(
  paths: CowooPaths,
  agent: MemoryAgent,
  content: string
): Promise<void> {
  const dir = await resolveSafeAgentMemoryDir(paths, agent, true)
  await writeSafeAgentMemoryFile(join(dir, MEMORY_INDEX_ASSET_KEY), content)
}

export async function deleteLegacyMemoryIndex(
  paths: CowooPaths,
  agent: MemoryAgent
): Promise<boolean> {
  const dir = await resolveSafeAgentMemoryDir(paths, agent, true)
  const result = await unlink(join(dir, MEMORY_INDEX_ASSET_KEY)).catch(ignoreMissing)
  return result !== null
}

export async function readLegacyTopicMemory(
  paths: CowooPaths,
  agent: MemoryAgent,
  topic: string
): Promise<string | null> {
  const file = await safeTopicFile(paths, agent, topic)
  return readSafeAgentMemoryFile(file)
}

export async function writeLegacyTopicMemory(
  paths: CowooPaths,
  agent: MemoryAgent,
  topic: string,
  content: string
): Promise<void> {
  const file = await safeTopicFile(paths, agent, topic)
  await writeSafeAgentMemoryFile(file, content)
}

export async function deleteLegacyTopicMemory(
  paths: CowooPaths,
  agent: MemoryAgent,
  topic: string
): Promise<boolean> {
  const file = await safeTopicFile(paths, agent, topic)
  const result = await unlink(file).catch(ignoreMissing)
  return result !== null
}

export async function listLegacyTopics(paths: CowooPaths, agent: MemoryAgent): Promise<string[]> {
  const dir = await resolveSafeAgentMemoryDir(paths, agent, true)
  const names = await readdir(dir, { withFileTypes: true }).catch(ignoreMissing)
  return (names ?? [])
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.slice(0, -3))
    .filter((topic) => TOPIC_SLUG_PATTERN.test(topic))
    .toSorted()
}
