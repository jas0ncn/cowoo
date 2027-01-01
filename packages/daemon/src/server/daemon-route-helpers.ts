import { timingSafeEqual } from 'node:crypto'
import { diagnosticErrorCode } from '@cowoo/shared'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { routePath } from 'hono/route'
import type { DaemonPrincipal, TurnCredentials } from '../auth/turn-credentials.js'
import type { DaemonLogWriter } from './daemon-log.js'

declare module 'hono' {
  interface ContextVariableMap {
    principal?: DaemonPrincipal
  }
}

export function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

export function createDaemonRestApp(
  token: string,
  turnCredentials: TurnCredentials,
  log?: DaemonLogWriter
): Hono {
  const app = new Hono()
  configureDaemonMiddleware(app, token, turnCredentials, log)
  app.get('/health', (c) => c.json({ status: 'ok', version: '0.0.1', pid: process.pid }))
  return app
}

export function configureDaemonMiddleware(
  app: Hono,
  token: string,
  turnCredentials: TurnCredentials,
  log?: DaemonLogWriter
): void {
  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      const response = error.getResponse()
      return c.newResponse(response.body, response)
    }
    return c.text('Internal Server Error', 500)
  })

  // Allow local Electron renderer (file:// -> "null" origin) and Vite dev server on loopback only.
  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          return origin
        }
        return ''
      },
      allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'Range'],
      exposeHeaders: ['Accept-Ranges', 'Content-Length', 'Content-Range', 'Content-Encoding'],
      maxAge: 600
    })
  )

  app.use('*', async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204)
    }
    if (
      (c.req.method === 'GET' || c.req.method === 'HEAD') &&
      /^\/api\/media\/[a-f0-9]{64}$/.test(c.req.path)
    ) {
      return next()
    }
    const authHeader = c.req.header('authorization')
    const provided = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!provided) return c.json({ error: 'Unauthorized' }, 401)
    if (tokensEqual(provided, token)) {
      c.set('principal', { kind: 'master' })
    } else {
      const grant = turnCredentials.resolve(provided)
      if (!grant) return c.json({ error: 'Unauthorized' }, 401)
      c.set('principal', { kind: 'agent_turn', grant })
    }
    await next()
    if (c.res.status >= 500) {
      log?.({
        event: 'request_failed',
        status: c.res.status,
        route: routePath(c),
        code: diagnosticErrorCode(c.error)
      })
    }
  })
}

export async function readJsonBody<T = Record<string, unknown>>(
  c: Context
): Promise<
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly response: Response }
> {
  try {
    const data = (await c.req.json()) as T
    return { ok: true, data }
  } catch {
    return { ok: false, response: c.json({ error: 'Invalid JSON request body' }, 400) }
  }
}

export function resolveProjectIdParam(c: Context, paramName = 'projectId'): string {
  const raw = c.req.param(paramName) ?? ''
  const principal = c.get('principal')
  return principal?.kind === 'agent_turn' && raw === 'current'
    ? principal.grant.caller.projectId
    : raw
}

export function resolveThreadIdParam(c: Context, paramName = 'threadId'): string {
  const raw = c.req.param(paramName) ?? ''
  const principal = c.get('principal')
  return principal?.kind === 'agent_turn' && raw === 'current'
    ? principal.grant.caller.threadId
    : raw
}

export function resolveAgentIdParam(c: Context, paramName = 'agentId'): string {
  const raw = c.req.param(paramName) ?? ''
  const principal = c.get('principal')
  return principal?.kind === 'agent_turn' && raw === 'me' ? principal.grant.caller.agentId : raw
}

export async function readOptionalJsonBody<T = Record<string, unknown>>(
  c: Context
): Promise<
  { readonly ok: true; readonly data: T } | { readonly ok: false; readonly response: Response }
> {
  const text = await c.req.text()
  if (!text.trim()) {
    return { ok: true, data: {} as T }
  }
  try {
    const data = JSON.parse(text) as T
    return { ok: true, data }
  } catch {
    return { ok: false, response: c.json({ error: 'Invalid JSON request body' }, 400) }
  }
}
