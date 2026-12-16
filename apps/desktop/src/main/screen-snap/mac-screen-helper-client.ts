import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { app, type Point } from 'electron'
import { join } from 'node:path'

const COLD_START_TIMEOUT = 2_000

export class MacScreenHelperClient {
  onTapEvent?: (message: Record<string, unknown>) => void
  private child?: ChildProcessWithoutNullStreams
  private timer?: NodeJS.Timeout
  private watch?: { id: number; click: (point: Point) => void; unavailable: () => void }
  private ready = false
  private nextId = 0
  private retryAt = 0
  private pending = new Map<number, (data: unknown) => void>()

  private start() {
    if (this.child) return this.child
    if (Date.now() < this.retryAt) return
    const executable = app.isPackaged
      ? join(process.resourcesPath, 'bin/cowoo-screen-helper')
      : join(app.getAppPath(), '.cache/screen-helper/cowoo-screen-helper')
    const child = spawn(executable, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.child = child
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      if (this.child !== child || line.length > 11 * 1024 * 1024) return
      try {
        const message = JSON.parse(line)
        const { id, data, event, watch, x, y } = message
        if (event) {
          if (this.onTapEvent) this.onTapEvent(message)
          if (
            event === 'desktopBlankClick' &&
            this.watch?.id === watch &&
            Number.isFinite(x) &&
            Number.isFinite(y)
          )
            this.watch?.click({ x, y })
          return
        }
        this.ready = true
        this.pending.get(id)?.(data)
      } catch {
        this.dispose()
      }
    })
    const failed = () => {
      if (this.child !== child) return
      this.retryAt = Date.now() + 1_000
      this.dispose()
    }
    child.stderr.resume()
    child.on('error', failed)
    child.stdin.on('error', failed)
    child.on('exit', failed)
    return child
  }

  watchDesktopClick(data: object, click: (point: Point) => void, unavailable: () => void) {
    const watch = { id: this.nextId + 1, click, unavailable }
    this.watch = watch
    void this.request('watchDesktopClick', { ...data, active: true }).then((reply) => {
      if (this.watch !== watch) return
      if (!reply || typeof reply !== 'object' || !('active' in reply) || reply.active !== true) {
        this.stopWatching()
        unavailable()
      }
    })
    return () => {
      if (this.watch === watch) this.stopWatching()
    }
  }

  private stopWatching() {
    if (!this.watch) return
    this.watch = undefined
    if (this.child) void this.request('watchDesktopClick', { active: false })
  }

  warmUp() {
    if (!this.child) void this.request('ping', {})
  }

  cancelScrollCapture() {
    if (this.child) void this.request('scrollCaptureCancel', {}, 1500)
  }

  clearCache() {
    this.stopWatching()
    if (this.child) void this.request('clearCache', {})
  }

  request(command: string, data: object, timeout = 650): Promise<unknown> {
    const child = this.start()
    if (!child) return Promise.resolve(undefined)
    clearTimeout(this.timer)
    const id = ++this.nextId
    const deadline = this.ready ? timeout : Math.max(timeout, COLD_START_TIMEOUT)
    return new Promise((resolve) => {
      const timeoutHandle = setTimeout(() => this.dispose(), deadline)
      this.pending.set(id, (value) => {
        clearTimeout(timeoutHandle)
        this.pending.delete(id)
        if (!this.pending.size && this.child && !this.watch) {
          this.timer = setTimeout(() => this.dispose(), 60_000)
          this.timer.unref()
        }
        resolve(value)
      })
      child.stdin.write(JSON.stringify({ ...data, id, command }) + '\n')
    })
  }

  dispose() {
    clearTimeout(this.timer)
    const child = this.child
    const watch = this.watch
    this.watch = undefined
    this.child = undefined
    if (child) this.onTapEvent?.({ event: 'hoverTapDisabled' })
    watch?.unavailable()
    this.ready = false
    child?.kill()
    for (const resolve of this.pending.values()) resolve(undefined)
  }
}
