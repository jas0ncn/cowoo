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
  readonly humanTriggered?: boolean
}

export interface TurnGrant {
  readonly caller: TurnCallerContext
  readonly browser: boolean
  readonly permissionMode: AgentPermissionMode
  readonly origin?: MessageOrigin
  readonly humanTriggered?: boolean
}

export type DaemonPrincipal =
  | { readonly kind: 'master' }
  | { readonly kind: 'agent_turn'; readonly grant: TurnGrant }

export type SessionIdentity = Omit<TurnCallerContext, 'sourceMessageId'>

export class TurnCredentials {
  private readonly grants = new Map<string, TurnGrant>()

  createSession({ projectId, threadId, agentId }: SessionIdentity) {
    const token = randomBytes(32).toString('base64url')
    let revoked = false

    return {
      token,
      begin: (
        sourceMessageId: string,
        browser: boolean,
        signal: AbortSignal,
        options?: TurnGrantOptions
      ) => {
        signal.throwIfAborted()
        if (revoked || this.grants.has(token)) throw new Error('Session cannot start another turn.')

        const grant: TurnGrant = {
          caller: { projectId, threadId, agentId, sourceMessageId },
          browser,
          permissionMode: options?.permissionMode ?? 'auto',
          origin: options?.origin,
          ...(options?.humanTriggered ? { humanTriggered: true } : {})
        }
        this.grants.set(token, grant)

        const end = () => {
          signal.removeEventListener('abort', end)
          if (this.grants.get(token) === grant) this.grants.delete(token)
        }
        signal.addEventListener('abort', end, { once: true })
        return end
      },
      revoke: () => {
        revoked = true
        this.grants.delete(token)
      }
    }
  }

  issue(
    caller: TurnCallerContext,
    browser: boolean,
    signal: AbortSignal,
    options?: TurnGrantOptions
  ): string {
    const session = this.createSession(caller)
    session.begin(caller.sourceMessageId, browser, signal, options)
    return session.token
  }

  resolve(token: string): TurnGrant | null {
    return this.grants.get(token) ?? null
  }
}
