import { randomInt, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  writeDiagnosticLog,
  UsageEventSchema,
  usageDuration,
  type UsageSettings
} from '@cowoo/shared'

export class UsageStatistics {
  private readonly endpoint: string | undefined
  private anonymousUserId: string | null = null
  private readonly pending = new Set<AbortController>()
  private ready = false
  private lastEventAt = 0
  private sessionId = ''

  constructor(
    private readonly appKey: string,
    private readonly settingsFile: string,
    private readonly systemProps: {
      appVersion: string
      osName: string
      osVersion: string
      isDebug: boolean
    },
    private readonly send: typeof fetch = fetch
  ) {
    const region = /^A-(US|EU)-\d+$/.exec(appKey)?.[1]?.toLowerCase()
    this.endpoint = region ? `https://${region}.aptabase.com/api/v0/event` : undefined
    if (!this.endpoint) return
    try {
      const id: unknown = JSON.parse(readFileSync(settingsFile, 'utf8')).anonymous_user_id
      if (typeof id === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) {
        this.anonymousUserId = id
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return
      try {
        this.setEnabled(true)
      } catch {
        // Keep reporting disabled if the installation ID cannot be persisted.
      }
    }
  }

  getSettings(): UsageSettings {
    return { available: Boolean(this.endpoint), enabled: this.anonymousUserId !== null }
  }

  setEnabled(enabled: boolean): UsageSettings {
    if (!this.endpoint || enabled === (this.anonymousUserId !== null)) return this.getSettings()
    const id = enabled ? randomUUID() : null
    const temporary = `${this.settingsFile}.${process.pid}.tmp`
    mkdirSync(dirname(this.settingsFile), { recursive: true })
    writeFileSync(temporary, JSON.stringify({ anonymous_user_id: id }), { mode: 0o600 })
    renameSync(temporary, this.settingsFile)
    this.anonymousUserId = id
    if (!id) {
      this.cancelPending()
      this.lastEventAt = 0
    } else if (this.ready) {
      this.reportStart()
    }
    return this.getSettings()
  }

  markReady(startupMs: number): void {
    if (this.ready) return
    this.ready = true
    this.reportStart(startupMs)
  }

  record(input: unknown): void {
    if (!this.anonymousUserId) return
    const parsed = UsageEventSchema.safeParse(input)
    if (!parsed.success) return
    const { name, ...props } = parsed.data
    this.post(name, props)
  }

  cancelPending(): void {
    for (const request of this.pending) request.abort()
    this.pending.clear()
  }

  private reportStart(startupMs?: number): void {
    if (!this.anonymousUserId) return
    this.post('app_started', {
      anonymous_user_id: this.anonymousUserId,
      ...(startupMs !== undefined && { startup_time: usageDuration(startupMs) })
    })
  }

  private post(eventName: string, props: Record<string, string | boolean | number>): void {
    if (!this.endpoint || this.pending.size >= 16) return
    const now = Date.now()
    if (now - this.lastEventAt > 60 * 60 * 1000) {
      this.sessionId = `${Math.floor(now / 1000)}${String(randomInt(100_000_000)).padStart(8, '0')}`
    }
    this.lastEventAt = now
    const request = new AbortController()
    this.pending.add(request)
    void this.send(this.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'App-Key': this.appKey },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(5000)]),
      body: JSON.stringify({
        timestamp: new Date(now).toISOString(),
        sessionId: this.sessionId,
        eventName,
        systemProps: { ...this.systemProps, sdkVersion: 'cowoo-desktop@1.0.0' },
        props
      })
    })
      .then((response) => {
        if (this.systemProps.isDebug && !request.signal.aborted) {
          if (response.ok)
            writeDiagnosticLog(console.info, 'usage', 'accepted', {
              name: eventName,
              status: response.status
            })
          else
            writeDiagnosticLog(console.warn, 'usage', 'rejected', {
              name: eventName,
              status: response.status
            })
        }
        void response.body?.cancel().catch(() => {})
      })
      .catch(() => {
        if (this.systemProps.isDebug && !request.signal.aborted) {
          writeDiagnosticLog(console.warn, 'usage', 'send_failed', { name: eventName })
        }
      })
      .finally(() => {
        this.pending.delete(request)
      })
  }
}
