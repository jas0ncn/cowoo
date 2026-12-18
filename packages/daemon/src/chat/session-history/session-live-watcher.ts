import { watch, type FSWatcher } from 'node:fs'
import { basename, dirname } from 'node:path'
import {
  diagnosticErrorCode,
  formatSessionRefKey,
  type DaemonWsEvent,
  type ExternalSessionSourceKind
} from '@cowoo/shared'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import { getFileRevision } from './safe-jsonl-reader.js'
import type { SessionIndexService } from './session-index-service.js'

const WATCH_DEBOUNCE_MS = 500

interface ActiveWatchEntry {
  readonly watcher: FSWatcher
  readonly targetPath: string
  lastRevision: string | null
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Watches only the currently viewed external read-only session's source file with 500ms throttling
 * and broadcasts live revision updates over WebSocket without holding idle file descriptors.
 */
export class SessionLiveWatcher {
  private readonly pending = new Map<string, Promise<boolean>>()
  private readonly active = new Map<string, ActiveWatchEntry>()

  constructor(
    private readonly indexService: Pick<SessionIndexService, 'resolveWatchTarget'>,
    private readonly broadcast: (event: DaemonWsEvent) => void,
    private readonly log?: DaemonLogWriter
  ) {}

  async watchSession(source: ExternalSessionSourceKind, sessionId: string): Promise<boolean> {
    const key = formatSessionRefKey({ source, sessionId })
    if (this.active.has(key)) return true

    const pending = this.pending.get(key)
    if (pending) return pending
    const isCurrent = (): boolean => this.pending.get(key) === opening
    const opening: Promise<boolean> = this.open(source, sessionId, key, isCurrent).finally(() => {
      if (isCurrent()) this.pending.delete(key)
    })
    this.pending.set(key, opening)
    return opening
  }

  private async open(
    source: ExternalSessionSourceKind,
    sessionId: string,
    key: string,
    isCurrent: () => boolean
  ): Promise<boolean> {
    const targetPath = await this.indexService.resolveWatchTarget(source, sessionId)
    if (!targetPath || !isCurrent()) return false

    const dir = dirname(targetPath)
    const targetName = basename(targetPath)
    const initialRevision = await getFileRevision(targetPath)
    if (!isCurrent()) return false

    try {
      const entry: ActiveWatchEntry = {
        watcher: watch(dir, (_eventType, filename) => {
          if (this.active.get(key) !== entry) return
          if (filename && filename !== targetName && !String(filename).startsWith(targetName)) {
            return
          }
          if (entry.timer) clearTimeout(entry.timer)
          entry.timer = setTimeout(() => {
            entry.timer = null
            void this.checkAndBroadcast(source, sessionId, entry)
          }, WATCH_DEBOUNCE_MS)
        }),
        targetPath,
        lastRevision: initialRevision,
        timer: null
      }
      entry.watcher.on('error', (error) => {
        this.log?.({ event: 'session_watch_failed', source, code: diagnosticErrorCode(error) })
        if (this.active.get(key) === entry) this.unwatchSession(source, sessionId)
      })
      this.active.set(key, entry)
      return true
    } catch (error) {
      this.log?.({ event: 'session_watch_failed', source, code: diagnosticErrorCode(error) })
      return false
    }
  }

  private async checkAndBroadcast(
    source: ExternalSessionSourceKind,
    sessionId: string,
    entry: ActiveWatchEntry
  ): Promise<void> {
    const nextRevision = await getFileRevision(entry.targetPath)
    if (this.active.get(formatSessionRefKey({ source, sessionId })) !== entry) return
    if (!nextRevision || nextRevision === entry.lastRevision) return
    entry.lastRevision = nextRevision
    this.broadcast({
      kind: 'external_session_updated',
      source,
      sessionId,
      updatedAt: Date.now(),
      revision: nextRevision
    })
  }

  unwatchSession(source: ExternalSessionSourceKind, sessionId: string): void {
    const key = formatSessionRefKey({ source, sessionId })
    this.pending.delete(key)
    this.closeEntry(key)
  }

  private closeEntry(key: string): void {
    const entry = this.active.get(key)
    if (!entry) return
    if (entry.timer) clearTimeout(entry.timer)
    try {
      entry.watcher.close()
    } catch {
      // Ignore already closed watcher.
    }
    this.active.delete(key)
  }

  closeAll(): void {
    this.pending.clear()
    for (const key of this.active.keys()) this.closeEntry(key)
  }
}
