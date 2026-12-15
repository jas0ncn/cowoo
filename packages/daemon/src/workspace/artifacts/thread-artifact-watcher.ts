import { watch, type FSWatcher } from 'node:fs'
import { sep } from 'node:path'
import { IGNORED_ARTIFACT_DIRS, isSystemGarbagePath } from '@cowoo/shared'
import type { scanArtifacts } from './thread-artifact-baseline.js'

type Scan = Awaited<ReturnType<typeof scanArtifacts>>
const idleMs = 5 * 60_000
const maxWatchedDirectories = 256

export class ThreadArtifactWatcher {
  private readonly watchers = new Map<string, FSWatcher>()
  private pending?: ReturnType<typeof setTimeout>
  private expiry?: ReturnType<typeof setTimeout>
  limited = false

  constructor(
    private readonly synchronize: () => void,
    private readonly idle: () => void
  ) {}

  watch(scan: Scan) {
    const directories = scan.directories.slice(0, maxWatchedDirectories)
    this.limited = scan.directories.length > directories.length
    const keep = new Set(directories.map(({ path }) => path))
    for (const [path, watcher] of this.watchers) {
      if (!keep.has(path)) {
        watcher.close()
        this.watchers.delete(path)
      }
    }
    for (const { path, excludeNames } of directories) {
      if (this.watchers.has(path)) continue
      try {
        const watcher = watch(path, { persistent: false }, (_kind, name) => {
          const relative = name?.split(sep).join('/')
          if (
            relative &&
            (excludeNames.has(relative.split('/')[0]!) ||
              isSystemGarbagePath(relative) ||
              IGNORED_ARTIFACT_DIRS.has(relative.toLowerCase()))
          )
            return
          clearTimeout(this.pending)
          this.pending = setTimeout(this.synchronize, 350).unref()
        }).on('error', () => {
          watcher.close()
          this.watchers.delete(path)
          this.limited = true
        })
        this.watchers.set(path, watcher)
      } catch {
        this.limited = true
      }
    }
  }

  touch() {
    clearTimeout(this.expiry)
    this.expiry = setTimeout(this.idle, idleMs).unref()
  }

  close() {
    clearTimeout(this.pending)
    clearTimeout(this.expiry)
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }
}
