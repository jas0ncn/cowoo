import type { NormalizedInboundMessage } from '@cowoo/connector'
import type { ConnectorAllowlistEntry } from '@cowoo/shared'

export const CONTACT_NEGATIVE_CACHE_TTL_MS = 5 * 60_000
export const FEISHU_CONTACT_PERMISSION_DENIED_CODE = 99991672
export const FEISHU_CONTACT_OUT_OF_SCOPE_CODE = 41050
const MAX_NAMES_PER_APP = 1_000

interface AppIdentityState {
  readonly namesById: Map<string, string>
  readonly botAppIdsByOpenId: Map<string, string | null>
  readonly negativeCacheUntil: Map<string, number>
  contactCircuitBroken: boolean
}

function isFallbackLabel(label: string): boolean {
  return label.startsWith('User (') || label === 'User' || label === 'Unknown' || label === 'Bot'
}

/**
 * Per-app passive identity cache with Contact API circuit-breaker (99991672)
 * and 5-minute negative cache (41050) for out-of-scope users.
 */
export class ConnectorIdentityCache {
  private readonly apps = new Map<string, AppIdentityState>()

  private ensureApp(appId: string): AppIdentityState {
    let state = this.apps.get(appId)
    if (!state) {
      state = {
        namesById: new Map(),
        botAppIdsByOpenId: new Map(),
        negativeCacheUntil: new Map(),
        contactCircuitBroken: false
      }
      this.apps.set(appId, state)
    }
    return state
  }

  learn(appId: string, id: string | undefined, displayName: string | undefined): void {
    const cleanId = id?.trim()
    const cleanName = displayName?.trim()
    if (!appId || !cleanId || !cleanName || isFallbackLabel(cleanName)) return
    const state = this.ensureApp(appId)
    if (state.namesById.has(cleanId)) {
      state.namesById.delete(cleanId)
    } else if (state.namesById.size >= MAX_NAMES_PER_APP) {
      const oldest = state.namesById.keys().next().value
      if (oldest !== undefined) state.namesById.delete(oldest)
    }
    state.namesById.set(cleanId, cleanName)
    state.negativeCacheUntil.delete(cleanId)
  }

  learnFromInboundMessage(
    appId: string,
    msg: Pick<NormalizedInboundMessage, 'senderOpenId' | 'senderUnionId' | 'mentions'>,
    allowlist: readonly ConnectorAllowlistEntry[]
  ): void {
    if (!appId) return
    for (const entry of allowlist) {
      const displayName = entry.displayName?.trim()
      if (!displayName) continue
      this.learn(appId, entry.id, displayName)
      if (
        msg.senderOpenId &&
        ((entry.idType === 'union_id' && entry.id === msg.senderUnionId) ||
          (entry.idType === 'open_id' && entry.id === msg.senderOpenId))
      ) {
        this.learn(appId, msg.senderOpenId, displayName)
      }
    }
    for (const mention of msg.mentions) {
      if (mention.openId && mention.name) {
        this.learn(appId, mention.openId, mention.name)
      }
    }
  }

  learnMentionAppId(appId: string, openId: string, botAppId: string | null): void {
    const cleanOpenId = openId.trim()
    if (!appId || !cleanOpenId) return
    const state = this.ensureApp(appId)
    if (state.botAppIdsByOpenId.has(cleanOpenId)) {
      state.botAppIdsByOpenId.delete(cleanOpenId)
    } else if (state.botAppIdsByOpenId.size >= MAX_NAMES_PER_APP) {
      const oldest = state.botAppIdsByOpenId.keys().next().value
      if (oldest !== undefined) state.botAppIdsByOpenId.delete(oldest)
    }
    state.botAppIdsByOpenId.set(cleanOpenId, botAppId?.trim() || null)
  }

  getMentionAppId(appId: string, openId: string): string | null | undefined {
    const cleanOpenId = openId.trim()
    if (!appId || !cleanOpenId) return undefined
    return this.apps.get(appId)?.botAppIdsByOpenId.get(cleanOpenId)
  }

  getName(appId: string, id: string): string | undefined {
    return this.apps.get(appId)?.namesById.get(id)
  }

  getKnownNames(appId: string): Map<string, string> {
    const state = this.apps.get(appId)
    return state ? new Map(state.namesById) : new Map()
  }

  isContactApiSkipped(appId: string, openId: string, now = Date.now()): boolean {
    const state = this.apps.get(appId)
    if (!state) return false
    if (state.contactCircuitBroken) return true
    const until = state.negativeCacheUntil.get(openId)
    if (until === undefined) return false
    if (until > now) return true
    state.negativeCacheUntil.delete(openId)
    return false
  }

  recordContactApiError(
    appId: string,
    openId: string,
    code: number | undefined,
    now = Date.now()
  ): void {
    if (!appId || code === undefined) return
    const state = this.ensureApp(appId)
    if (code === FEISHU_CONTACT_PERMISSION_DENIED_CODE) {
      state.contactCircuitBroken = true
      return
    }
    if (code === FEISHU_CONTACT_OUT_OF_SCOPE_CODE && openId.trim()) {
      state.negativeCacheUntil.set(openId.trim(), now + CONTACT_NEGATIVE_CACHE_TTL_MS)
    }
  }

  clear(): void {
    this.apps.clear()
  }
}
