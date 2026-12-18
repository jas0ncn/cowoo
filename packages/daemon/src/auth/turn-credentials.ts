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

const CHAT_MCP_ROUTES = new Set(['/api/mcp/tools', '/api/mcp/call'])
const BROWSER_MCP_ROUTES = new Set(['/api/mcp/browser/tools', '/api/mcp/browser/call'])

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

  callerCheck(token: string, method: string, path: string): ((body: unknown) => boolean) | null {
    const grant = this.grants.get(token)
    if (!grant || method !== 'POST') return null
    if (!CHAT_MCP_ROUTES.has(path) && !(grant.browser && BROWSER_MCP_ROUTES.has(path))) return null

    return (body) => {
      const caller = (body as { caller?: Partial<TurnCallerContext> } | null)?.caller
      // The turn may finish while the request body is still arriving.
      return (
        this.grants.get(token) === grant &&
        !!caller &&
        caller.projectId === grant.caller.projectId &&
        caller.threadId === grant.caller.threadId &&
        caller.agentId === grant.caller.agentId &&
        caller.sourceMessageId === grant.caller.sourceMessageId
      )
    }
  }
}
