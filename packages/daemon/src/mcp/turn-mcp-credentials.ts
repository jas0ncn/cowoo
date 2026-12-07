import { randomBytes } from 'node:crypto'
import type { CowooMcpEndpoint } from './cowoo-mcp-launcher.js'

type Caller = Pick<CowooMcpEndpoint, 'projectId' | 'threadId' | 'agentId' | 'sourceMessageId'>

const CHAT_ROUTES = new Set(['/api/mcp/tools', '/api/mcp/call'])
const BROWSER_ROUTES = new Set(['/api/mcp/browser/tools', '/api/mcp/browser/call'])

export class TurnMcpCredentials {
  private readonly grants = new Map<string, { caller: Caller; browser: boolean }>()

  issue(caller: Caller, browser: boolean, signal: AbortSignal): string {
    signal.throwIfAborted()
    const token = randomBytes(32).toString('base64url')
    this.grants.set(token, { caller, browser })
    signal.addEventListener('abort', () => this.grants.delete(token), { once: true })

    return token
  }

  async authorize(token: string, request: Request, path: string): Promise<boolean> {
    const grant = this.grants.get(token)
    if (!grant || request.method !== 'POST') return false
    if (!CHAT_ROUTES.has(path) && !(grant.browser && BROWSER_ROUTES.has(path))) return false

    try {
      const body = (await request.clone().json()) as { caller?: Partial<Caller> }
      const caller = body.caller
      return (
        this.grants.has(token) &&
        !!caller &&
        caller.projectId === grant.caller.projectId &&
        caller.threadId === grant.caller.threadId &&
        caller.agentId === grant.caller.agentId &&
        caller.sourceMessageId === grant.caller.sourceMessageId
      )
    } catch {
      return false
    }
  }
}
