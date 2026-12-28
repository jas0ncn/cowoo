import { watch, type FSWatcher } from 'node:fs'
import { sep } from 'node:path'
import { IGNORED_ARTIFACT_DIRS, isSystemGarbagePath } from '@cowoo/shared'
import type { scanArtifacts } from './thread-artifact-baseline.js'

type Scan = Awaited<ReturnType<typeof scanArtifacts>>
const idleMs = 5 * 60_000
const maxWatchedDirectories = 256
const supportsNativeRecursiveWatch = process.platform === 'darwin' || process.platform === 'win32'

function isIgnoredWatchPath(relativePath: string, excludeNames: ReadonlySet<string>): boolean {
  const segments = relativePath.split('/').filter(Boolean)
  if (segments.length === 0) return false
  if (excludeNames.has(segments[0]!)) return true
  if (isSystemGarbagePath(relativePath)) return true
  return segments.some((segment) => IGNORED_ARTIFACT_DIRS.has(segment.toLowerCase()))
}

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
    const targets = supportsNativeRecursiveWatch
      ? scan.roots.map(({ path, excludeNames }) => ({ path, excludeNames, recursive: true }))
      : scan.directories
          .slice(0, maxWatchedDirectories)
          .map(({ path, excludeNames }) => ({ path, excludeNames, recursive: false }))

    this.limited = !supportsNativeRecursiveWatch && scan.directories.length > maxWatchedDirectories

    const keep = new Set(targets.map(({ path }) => path))
    for (const [path, watcher] of this.watchers) {
      if (!keep.has(path)) {
        watcher.close()
        this.watchers.delete(path)
      }
    }

    for (const { path, excludeNames, recursive } of targets) {
      if (this.watchers.has(path)) continue
      try {
        const watcher = watch(
          path,
          recursive ? { recursive: true, persistent: false } : { persistent: false },
          (_kind, name) => {
            const relative = name ? name.toString().split(sep).join('/') : undefined
            if (relative && isIgnoredWatchPath(relative, excludeNames)) return
            clearTimeout(this.pending)
            this.pending = setTimeout(this.synchronize, 350).unref()
          }
        ).on('error', () => {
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
