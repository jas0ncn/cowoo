import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EngineKind, TransportKind } from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { MemoryProfileFingerprint } from './memory-profile-fingerprint.js'

export interface MemoryExposureRecord {
  readonly id: string
  readonly revision: number
  readonly shared?: boolean
  readonly projectId?: string
}

export interface MemorySessionRecord {
  readonly nativeSessionId: string
  readonly transport: TransportKind
  readonly engine: EngineKind
  readonly audienceKey: string
  readonly memoryEpoch: number
  readonly exposures: readonly MemoryExposureRecord[]
  readonly profileVersion: string | null
  readonly profileFingerprint?: MemoryProfileFingerprint
  readonly committedAt: number
}

export interface MemoryThreadSessionState {
  readonly replayFloor: number | null
  readonly sessions: Readonly<Record<string, MemorySessionRecord>>
}

export type MemorySessionStateRead =
  | { readonly kind: 'ok'; readonly state: MemoryThreadSessionState | null }
  | { readonly kind: 'missing' }
  | { readonly kind: 'damaged'; readonly reason: string }
  | { readonly kind: 'unreadable'; readonly reason: string }

export interface MemorySessionStateStore {
  read(threadId: string, agentId: string): Promise<MemoryThreadSessionState | null>
  readState?(threadId: string, agentId: string): Promise<MemorySessionStateRead>
  write(threadId: string, agentId: string, state: MemoryThreadSessionState): Promise<void>
  copyBranchState?(sourceThreadId: string, destinationThreadId: string): Promise<void>
}

export class MemorySessionStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MemorySessionStateError'
  }
}

interface PersistedStateFile {
  readonly version: 1
  readonly threads: Record<string, MemoryThreadSessionState>
}

type LoadedStateFile =
  | { readonly kind: 'ok'; readonly file: PersistedStateFile }
  | { readonly kind: 'missing' }
  | { readonly kind: 'damaged'; readonly reason: string }
  | { readonly kind: 'unreadable'; readonly reason: string }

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validExposure(value: unknown): value is MemoryExposureRecord {
  if (!isPlainObject(value)) {
    return false
  }

  return (
    typeof value['id'] === 'string' &&
    value['id'].length > 0 &&
    typeof value['revision'] === 'number' &&
    Number.isInteger(value['revision']) &&
    value['revision'] > 0 &&
    (value['shared'] === undefined || typeof value['shared'] === 'boolean') &&
    (value['projectId'] === undefined ||
      (typeof value['projectId'] === 'string' && value['projectId'].length > 0))
  )
}

function validFingerprint(value: unknown): value is MemoryProfileFingerprint {
  if (!isPlainObject(value)) {
    return false
  }

  const structured = value['structuredSensitiveHash']
  const lines = value['sharedLineHashes']
  return (
    (structured === null || (typeof structured === 'string' && structured.length > 0)) &&
    Array.isArray(lines) &&
    lines.every((line) => typeof line === 'string' && line.length > 0)
  )
}

export function validMemorySessionRecord(value: unknown): value is MemorySessionRecord {
  if (!isPlainObject(value)) {
    return false
  }

  return (
    typeof value['nativeSessionId'] === 'string' &&
    value['nativeSessionId'].length > 0 &&
    typeof value['transport'] === 'string' &&
    typeof value['engine'] === 'string' &&
    typeof value['audienceKey'] === 'string' &&
    value['audienceKey'].length > 0 &&
    typeof value['memoryEpoch'] === 'number' &&
    Number.isInteger(value['memoryEpoch']) &&
    value['memoryEpoch'] >= 0 &&
    Array.isArray(value['exposures']) &&
    value['exposures'].every(validExposure) &&
    (typeof value['profileVersion'] === 'string' || value['profileVersion'] === null) &&
    (value['profileFingerprint'] === undefined || validFingerprint(value['profileFingerprint'])) &&
    typeof value['committedAt'] === 'number' &&
    Number.isFinite(value['committedAt'])
  )
}

function normalizeThreadState(value: unknown): MemoryThreadSessionState | null {
  if (!isPlainObject(value) || !isPlainObject(value['sessions'])) {
    return null
  }

  const replayFloor = value['replayFloor']
  if (replayFloor !== null && (typeof replayFloor !== 'number' || !Number.isFinite(replayFloor))) {
    return null
  }

  const sessions: Record<string, MemorySessionRecord> = {}
  for (const [key, entry] of Object.entries(value['sessions'])) {
    if (!validMemorySessionRecord(entry)) {
      return null
    }

    sessions[key] = entry
  }

  return { replayFloor: replayFloor as number | null, sessions }
}

function parseStateFile(text: string): LoadedStateFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { kind: 'damaged', reason: 'invalid_json' }
  }

  if (!isPlainObject(parsed) || parsed['version'] !== 1 || !isPlainObject(parsed['threads'])) {
    return { kind: 'damaged', reason: 'unsupported_structure' }
  }

  const threads: Record<string, MemoryThreadSessionState> = {}
  for (const [key, value] of Object.entries(parsed['threads'])) {
    const normalized = normalizeThreadState(value)
    if (!normalized) {
      return { kind: 'damaged', reason: 'invalid_thread_state' }
    }

    threads[key] = normalized
  }

  return { kind: 'ok', file: { version: 1, threads } }
}

export async function readMemorySessionState(
  store: MemorySessionStateStore,
  threadId: string,
  agentId: string
): Promise<MemorySessionStateRead> {
  if (store.readState) {
    try {
      return await store.readState(threadId, agentId)
    } catch (error) {
      return {
        kind: 'unreadable',
        reason: error instanceof Error ? error.message : 'read_failed'
      }
    }
  }

  try {
    const state = await store.read(threadId, agentId)
    return state === null ? { kind: 'missing' } : { kind: 'ok', state }
  } catch (error) {
    return {
      kind: 'unreadable',
      reason: error instanceof Error ? error.message : 'read_failed'
    }
  }
}

export async function copyBranchSessionState(
  store: MemorySessionStateStore,
  sourceThreadId: string,
  destinationThreadId: string
): Promise<void> {
  if (store.copyBranchState) {
    await store.copyBranchState(sourceThreadId, destinationThreadId)
  }
}

function maxReplayFloor(
  left: number | null | undefined,
  right: number | null | undefined
): number | null {
  if (left == null && right == null) return null
  return Math.max(left ?? 0, right ?? 0)
}

export class FileMemorySessionStateStore implements MemorySessionStateStore {
  readonly file: string

  constructor(paths: Pick<CowooPaths, 'rootDir'>) {
    this.file = join(paths.rootDir, 'memory-session-state.json')
  }

  private async loadFile(): Promise<LoadedStateFile> {
    let text: string
    try {
      text = await readFile(this.file, 'utf8')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        return { kind: 'missing' }
      }

      return { kind: 'unreadable', reason: code ?? 'read_error' }
    }

    return parseStateFile(text)
  }

  private async writeFileState(file: PersistedStateFile): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(file, null, 2), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600
      })
      await rename(temporary, this.file)
    } finally {
      await rm(temporary, { force: true })
    }
  }

  async readState(threadId: string, agentId: string): Promise<MemorySessionStateRead> {
    return withFileQueue(this.file, async () => {
      const loaded = await this.loadFile()
      if (loaded.kind !== 'ok') {
        return loaded
      }

      return { kind: 'ok', state: loaded.file.threads[threadKey(threadId, agentId)] ?? null }
    })
  }

  async read(threadId: string, agentId: string): Promise<MemoryThreadSessionState | null> {
    const result = await this.readState(threadId, agentId)
    if (result.kind === 'ok') {
      return result.state
    }

    if (result.kind === 'missing') {
      return null
    }

    throw new MemorySessionStateError(`Memory session state ${result.kind}: ${result.reason}`)
  }

  async write(threadId: string, agentId: string, next: MemoryThreadSessionState): Promise<void> {
    await withFileQueue(this.file, async () => {
      const loaded = await this.loadFile()
      if (loaded.kind === 'damaged' || loaded.kind === 'unreadable') {
        throw new MemorySessionStateError(`Memory session state ${loaded.kind}: ${loaded.reason}`)
      }

      const file = loaded.kind === 'ok' ? loaded.file : { version: 1 as const, threads: {} }
      file.threads[threadKey(threadId, agentId)] = next
      await this.writeFileState(file)
    })
  }

  async copyBranchState(sourceThreadId: string, destinationThreadId: string): Promise<void> {
    await withFileQueue(this.file, async () => {
      const loaded = await this.loadFile()
      if (loaded.kind === 'missing') {
        return
      }

      if (loaded.kind !== 'ok') {
        throw new MemorySessionStateError(`Memory session state ${loaded.kind}: ${loaded.reason}`)
      }

      const prefix = `${sourceThreadId}\u0000`
      let changed = false
      for (const [key, source] of Object.entries(loaded.file.threads)) {
        if (!key.startsWith(prefix)) {
          continue
        }

        const agentId = key.slice(prefix.length)
        const destinationKey = threadKey(destinationThreadId, agentId)
        const existing = loaded.file.threads[destinationKey]
        loaded.file.threads[destinationKey] = {
          replayFloor: maxReplayFloor(existing?.replayFloor, source.replayFloor),
          sessions: { ...source.sessions, ...existing?.sessions }
        }
        changed = true
      }

      if (changed) {
        await this.writeFileState(loaded.file)
      }
    })
  }

  async copyReplayFloors(sourceThreadId: string, destinationThreadId: string): Promise<void> {
    await this.copyBranchState(sourceThreadId, destinationThreadId)
  }
}

export class InMemoryMemorySessionStateStore implements MemorySessionStateStore {
  private readonly states = new Map<string, MemoryThreadSessionState>()

  async readState(threadId: string, agentId: string): Promise<MemorySessionStateRead> {
    const state = this.states.get(threadKey(threadId, agentId))
    if (!state) {
      return { kind: 'missing' }
    }

    const normalized = normalizeThreadState(state)
    return normalized
      ? { kind: 'ok', state: normalized }
      : { kind: 'damaged', reason: 'invalid_thread_state' }
  }

  async read(threadId: string, agentId: string): Promise<MemoryThreadSessionState | null> {
    const result = await this.readState(threadId, agentId)
    return result.kind === 'ok' ? result.state : null
  }

  async write(threadId: string, agentId: string, state: MemoryThreadSessionState): Promise<void> {
    this.states.set(threadKey(threadId, agentId), state)
  }

  async copyBranchState(sourceThreadId: string, destinationThreadId: string): Promise<void> {
    const prefix = `${sourceThreadId}\u0000`
    for (const [key, source] of this.states.entries()) {
      if (!key.startsWith(prefix)) {
        continue
      }

      const agentId = key.slice(prefix.length)
      const destinationKey = threadKey(destinationThreadId, agentId)
      const existing = this.states.get(destinationKey)
      this.states.set(destinationKey, {
        replayFloor: maxReplayFloor(existing?.replayFloor, source.replayFloor),
        sessions: { ...source.sessions, ...existing?.sessions }
      })
    }
  }
}
