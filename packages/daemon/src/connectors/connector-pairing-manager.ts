import { randomInt } from 'node:crypto'
import type { ConnectorPairingSession, ConnectorProviderId, DaemonWsEvent } from '@cowoo/shared'

const PAIRING_TTL_MS = 5 * 60_000

export class ConnectorPairingManager {
  private readonly sessions = new Map<
    ConnectorProviderId,
    { readonly session: ConnectorPairingSession; readonly timer: ReturnType<typeof setTimeout> }
  >()

  constructor(private readonly broadcast: (event: DaemonWsEvent) => void) {}

  dispose(): void {
    for (const entry of this.sessions.values()) clearTimeout(entry.timer)
    this.sessions.clear()
  }

  start(provider: ConnectorProviderId): ConnectorPairingSession {
    const existing = this.sessions.get(provider)
    if (existing) clearTimeout(existing.timer)

    const code = String(randomInt(100_000, 1_000_000))
    const session: ConnectorPairingSession = {
      provider,
      code,
      expiresAt: Date.now() + PAIRING_TTL_MS
    }
    const timer = setTimeout(() => {
      if (this.sessions.get(provider)?.session.code === code) {
        this.sessions.delete(provider)
        this.broadcast({ kind: 'connector_pairing_updated', provider, pairing: null })
      }
    }, PAIRING_TTL_MS)
    timer.unref?.()

    this.sessions.set(provider, { session, timer })
    this.broadcast({ kind: 'connector_pairing_updated', provider, pairing: session })
    return session
  }

  consume(provider: ConnectorProviderId, code: string): boolean {
    const entry = this.sessions.get(provider)
    if (!entry) return false
    if (entry.session.expiresAt < Date.now() || entry.session.code !== code.trim()) {
      return false
    }
    clearTimeout(entry.timer)
    this.sessions.delete(provider)
    return true
  }
}
