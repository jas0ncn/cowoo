import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EngineKind, TransportKind } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'

export interface MemoryExposureRecord {
  readonly id: string
  readonly revision: number
  readonly shared?: boolean
}

export interface MemorySessionRecord {
  readonly nativeSessionId: string
  readonly transport: TransportKind
  readonly engine: EngineKind
  readonly audienceKey: string
  readonly memoryEpoch: number
  readonly exposures: readonly MemoryExposureRecord[]
  readonly profileVersion: string | null
  readonly committedAt: number
}

export interface MemoryThreadSessionState {
  readonly replayFloor: number | null
  readonly sessions: Readonly<Record<string, MemorySessionRecord>>
}

export interface MemorySessionStateStore {
  read(threadId: string, agentId: string): Promise<MemoryThreadSessionState | null>
  write(threadId: string, agentId: string, state: MemoryThreadSessionState): Promise<void>
}

interface PersistedStateFile {
  readonly version: 1
  readonly threads: Record<string, MemoryThreadSessionState>
}

const fileQueues = new Map<string, Promise<unknown>>()

function threadKey(threadId: string, agentId: string): string {
  return `${threadId}\u0000${agentId}`
}

function withFileQueue<T>(file: string, task: () => Promise<T>): Promise<T> {
  const previous = fileQueues.get(file) ?? Promise.resolve()
  const run = previous.then(task, task)
  const tail = run.catch(() => undefined)
  fileQueues.set(file, tail)
  return run
}

function validRecord(value: unknown): value is MemorySessionRecord {
  if (!value || typeof value !== 'object') {
    return false
  }

  const record = value as Record<string, unknown>
  return (
    typeof record['nativeSessionId'] === 'string' &&
    typeof record['transport'] === 'string' &&
    typeof record['engine'] === 'string' &&
    typeof record['audienceKey'] === 'string' &&
    typeof record['memoryEpoch'] === 'number' &&
    Array.isArray(record['exposures']) &&
    (typeof record['profileVersion'] === 'string' || record['profileVersion'] === null) &&
    typeof record['committedAt'] === 'number'
  )
}

function normalizeThreadState(value: unknown): MemoryThreadSessionState | null {
  if (!value || typeof value !== 'object') {
    return null
  }

  const raw = value as Record<string, unknown>
  const sessions: Record<string, MemorySessionRecord> = {}
  if (raw['sessions'] && typeof raw['sessions'] === 'object') {
    for (const [key, entry] of Object.entries(raw['sessions'] as Record<string, unknown>)) {
      if (validRecord(entry)) {
        sessions[key] = entry
      }
    }
  }

  const replayFloor = typeof raw['replayFloor'] === 'number' ? raw['replayFloor'] : null
  return { replayFloor, sessions }
}

export class FileMemorySessionStateStore implements MemorySessionStateStore {
  readonly file: string

  constructor(paths: Pick<CowooPaths, 'rootDir'>) {
    this.file = join(paths.rootDir, 'memory-session-state.json')
  }

  private async readFileState(): Promise<PersistedStateFile> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as unknown
      if (!parsed || typeof parsed !== 'object') {
        return { version: 1, threads: {} }
      }

      const threadsRaw = (parsed as Record<string, unknown>)['threads']
      const threads: Record<string, MemoryThreadSessionState> = {}
      if (threadsRaw && typeof threadsRaw === 'object') {
        for (const [key, value] of Object.entries(threadsRaw as Record<string, unknown>)) {
          const state = normalizeThreadState(value)
          if (state) {
            threads[key] = state
          }
        }
      }

      return { version: 1, threads }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 1, threads: {} }
      }

      // A corrupt or unreadable state file must fail closed instead of resuming an untracked session.
      return { version: 1, threads: {} }
    }
  }

  private async writeFileState(state: PersistedStateFile): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${process.pid}.${Date.now()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(state, null, 2), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600
      })
      await rename(temporary, this.file)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  async read(threadId: string, agentId: string): Promise<MemoryThreadSessionState | null> {
    return withFileQueue(this.file, async () => {
      const state = await this.readFileState()
      return state.threads[threadKey(threadId, agentId)] ?? null
    })
  }

  async write(threadId: string, agentId: string, next: MemoryThreadSessionState): Promise<void> {
    await withFileQueue(this.file, async () => {
      const state = await this.readFileState()
      state.threads[threadKey(threadId, agentId)] = next
      await this.writeFileState(state)
    })
  }

  async copyReplayFloors(sourceThreadId: string, destinationThreadId: string): Promise<void> {
    await withFileQueue(this.file, async () => {
      const state = await this.readFileState()
      let changed = false
      for (const [key, source] of Object.entries(state.threads)) {
        if (source.replayFloor === null) {
          continue
        }

        const [threadId, agentId] = key.split('\u0000')
        if (threadId !== sourceThreadId || !agentId) {
          continue
        }

        const destinationKey = threadKey(destinationThreadId, agentId)
        const existing = state.threads[destinationKey]
        state.threads[destinationKey] = {
          replayFloor: Math.max(existing?.replayFloor ?? 0, source.replayFloor),
          sessions: existing?.sessions ?? {}
        }
        changed = true
      }

      if (changed) {
        await this.writeFileState(state)
      }
    })
  }
}

export class InMemoryMemorySessionStateStore implements MemorySessionStateStore {
  private readonly states = new Map<string, MemoryThreadSessionState>()

  async read(threadId: string, agentId: string): Promise<MemoryThreadSessionState | null> {
    return this.states.get(threadKey(threadId, agentId)) ?? null
  }

  async write(threadId: string, agentId: string, state: MemoryThreadSessionState): Promise<void> {
    this.states.set(threadKey(threadId, agentId), state)
  }
}
