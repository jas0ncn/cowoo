import { randomBytes } from 'node:crypto'
import type { AgentPermissionMode, MessageOrigin } from '@cowoo/shared'

export interface TurnCallerContext {
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
  readonly sourceMessageId: string
}

export interface TurnGrantOptions {
  readonly permissionMode?: AgentPermissionMode
  readonly origin?: MessageOrigin
}

export interface TurnGrant {
  readonly caller: TurnCallerContext
  readonly browser: boolean
  readonly permissionMode: AgentPermissionMode
  readonly origin?: MessageOrigin
}

export type DaemonPrincipal =
  | { readonly kind: 'master' }
  | { readonly kind: 'agent_turn'; readonly grant: TurnGrant }

/**
 * Issues short-lived, turn-scoped bearer tokens bound to a specific caller context and revoked
 * automatically when the turn's AbortSignal fires.
 */
export class TurnCredentials {
  private readonly grants = new Map<string, TurnGrant>()

  issue(
    caller: TurnCallerContext,
    browser: boolean,
    signal: AbortSignal,
    options?: TurnGrantOptions
  ): string {
    signal.throwIfAborted()
    const token = randomBytes(32).toString('base64url')
    this.grants.set(token, {
      caller,
      browser,
      permissionMode: options?.permissionMode ?? 'auto',
      origin: options?.origin
    })
    signal.addEventListener('abort', () => this.grants.delete(token), { once: true })

    return token
  }

  resolve(token: string): TurnGrant | null {
    return this.grants.get(token) ?? null
  }
}
