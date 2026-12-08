import { createHash, randomUUID } from 'node:crypto'
import { constants, watch, type FSWatcher } from 'node:fs'
import { open, stat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { DaemonWsEvent } from '@cowoo/shared'

const WATCH_DEBOUNCE_MS = 400
const MAX_HASH_BYTES = 2 * 1024 * 1024

interface WatchRecord {
  readonly watchId: string
  readonly canonicalPath: string
  readonly parentDir: string
  readonly fileName: string
  readonly projectId: string
  readonly threadId: string | null
  readonly logicalPath: string
}

interface DirectoryEntry {
  readonly watcher: FSWatcher
  readonly children: Map<string, Set<string>>
  readonly timers: Map<string, ReturnType<typeof setTimeout>>
}

export interface WorkspaceFileWatchInput {
  readonly projectId: string
  readonly threadId: string | null
  readonly logicalPath: string
  readonly targetPath: string
}

/**
 * Tracks the workspace files opened in the desktop sidebar. Watchers are keyed by parent
 * directory and reference-counted per file so opening many tabs in one folder shares a single
 * `fs.watch`; the last subscriber for a directory releases it.
 */
export class WorkspaceFileWatcher {
  private readonly records = new Map<string, WatchRecord>()
  private readonly directories = new Map<string, DirectoryEntry>()
  private readonly revisions = new Map<string, string | null>()

  constructor(private readonly broadcast: (event: DaemonWsEvent) => void) {}

  async subscribe(input: WorkspaceFileWatchInput): Promise<string | null> {
    const target = await resolveWatchTarget(input.targetPath)
    if (!target) return null

    const entry = this.ensureDirectory(target.parentDir)
    if (!entry) return null

    const watchId = randomUUID()
    const record: WatchRecord = {
      watchId,
      canonicalPath: target.canonicalPath,
      parentDir: target.parentDir,
      fileName: target.fileName,
      projectId: input.projectId,
      threadId: input.threadId,
      logicalPath: input.logicalPath
    }
    this.records.set(watchId, record)
    if (!this.revisions.has(target.canonicalPath)) {
      this.revisions.set(target.canonicalPath, await computeRevision(target.canonicalPath))
    }

    const ids = entry.children.get(target.fileName) ?? new Set<string>()
    ids.add(watchId)
    entry.children.set(target.fileName, ids)
    return watchId
  }

  unsubscribe(watchId: string): void {
    const record = this.records.get(watchId)
    if (!record) return
    this.records.delete(watchId)

    const entry = this.directories.get(record.parentDir)
    if (entry) {
      const ids = entry.children.get(record.fileName)
      ids?.delete(watchId)
      if (ids && ids.size === 0) entry.children.delete(record.fileName)
      if (entry.children.size === 0) this.closeDirectory(record.parentDir)
    }

    const stillReferenced = [...this.records.values()].some(
      (item) => item.canonicalPath === record.canonicalPath
    )
    if (!stillReferenced) this.revisions.delete(record.canonicalPath)
  }

  closeAll(): void {
    for (const dir of this.directories.keys()) this.closeDirectory(dir)
    this.records.clear()
    this.revisions.clear()
  }

  private ensureDirectory(parentDir: string): DirectoryEntry | null {
    const existing = this.directories.get(parentDir)
    if (existing) return existing

    let watcher: FSWatcher
    try {
      watcher = watch(parentDir, (_eventType, filename) => {
        const entry = this.directories.get(parentDir)
        if (!entry) return
        const names = filename ? [String(filename)] : [...entry.children.keys()]
        for (const name of names) {
          if (!entry.children.has(name)) continue
          this.scheduleFlush(parentDir, entry, name)
        }
      })
    } catch {
      return null
    }
    const entry: DirectoryEntry = { watcher, children: new Map(), timers: new Map() }
    watcher.on('error', () => this.closeDirectory(parentDir))
    this.directories.set(parentDir, entry)
    return entry
  }

  private scheduleFlush(parentDir: string, entry: DirectoryEntry, fileName: string): void {
    const pending = entry.timers.get(fileName)
    if (pending) clearTimeout(pending)
    entry.timers.set(
      fileName,
      setTimeout(() => {
        entry.timers.delete(fileName)
        void this.flush(parentDir, fileName)
      }, WATCH_DEBOUNCE_MS)
    )
  }

  private async flush(parentDir: string, fileName: string): Promise<void> {
    const entry = this.directories.get(parentDir)
    if (!entry) return
    const ids = entry.children.get(fileName)
    if (!ids || ids.size === 0) return
    const records = [...ids]
      .map((id) => this.records.get(id))
      .filter((item): item is WatchRecord => item !== undefined)
    if (records.length === 0) return

    const canonicalPath = records[0]!.canonicalPath
    const revision = await computeRevision(canonicalPath)
    if (revision === (this.revisions.get(canonicalPath) ?? null)) return
    this.revisions.set(canonicalPath, revision)

    const deleted = revision === null
    const seen = new Set<string>()
    for (const record of records) {
      const key = JSON.stringify([record.projectId, record.threadId, record.logicalPath])
      if (seen.has(key)) continue
      seen.add(key)
      this.broadcast({
        kind: 'workspace_file_updated',
        projectId: record.projectId,
        threadId: record.threadId,
        path: record.logicalPath,
        revision,
        deleted
      })
    }
  }

  private closeDirectory(parentDir: string): void {
    const entry = this.directories.get(parentDir)
    if (!entry) return
    for (const timer of entry.timers.values()) clearTimeout(timer)
    entry.timers.clear()
    try {
      entry.watcher.close()
    } catch {
      // Ignore already closed watcher.
    }
    this.directories.delete(parentDir)
  }
}

async function resolveWatchTarget(
  targetPath: string
): Promise<{ canonicalPath: string; parentDir: string; fileName: string } | null> {
  const canonical = await realpath(targetPath).catch(() => null)
  if (canonical)
    return {
      canonicalPath: canonical,
      parentDir: dirname(canonical),
      fileName: basename(canonical)
    }
  const parentDir = await realpath(dirname(targetPath)).catch(() => null)
  if (!parentDir) return null
  const fileName = basename(targetPath)
  return { canonicalPath: join(parentDir, fileName), parentDir, fileName }
}

async function computeRevision(canonicalPath: string): Promise<string | null> {
  let info
  try {
    info = await stat(canonicalPath)
  } catch {
    return null
  }
  if (!info.isFile()) return null
  const opaqueRevision = `${Math.trunc(info.mtimeMs)}:${info.size}`
  if (info.size > MAX_HASH_BYTES) return opaqueRevision
  try {
    const handle = await open(canonicalPath, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const buffer = Buffer.alloc(info.size)
      let offset = 0
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset)
        if (!bytesRead) break
        offset += bytesRead
      }
      return createHash('sha256').update(buffer.subarray(0, offset)).digest('hex')
    } finally {
      await handle.close()
    }
  } catch {
    return opaqueRevision
  }
}
