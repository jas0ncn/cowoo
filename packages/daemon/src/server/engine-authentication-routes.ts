import {
  type EngineCliSettings,
  type EngineKind,
  EngineKindSchema,
  type EngineProbeStatus,
  EngineSignInModeSchema,
  type EngineSignOutResponse,
  type StartEngineSignInResponse
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { EngineAuthentication } from '../engines/engine-authentication.js'
import { supportsEngineSignInTerminal } from '../engines/engine-sign-in-terminal.js'

const terminalRequired = {
  error: 'This authentication action requires an interactive terminal.',
  code: 'terminal-required'
} as const

export function registerEngineAuthenticationRoutes(
  app: Hono,
  engineAuthentication: EngineAuthentication,
  authenticationTarget: (
    engine: EngineKind
  ) => Promise<{ probe: EngineProbeStatus; settings: EngineCliSettings } | undefined>
): void {
  app.get('/api/settings/engines/:engine/sign-in', async (c) => {
    const engine = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!engine.success) return c.json({ error: 'Invalid engine.' }, 400)
    const target = await authenticationTarget(engine.data)
    // Read-only ACP status remains available for profiles the native terminal cannot select.
    const supportsAcpStatus =
      target?.probe.engine === 'antigravity' &&
      target.probe.available &&
      target.probe.executablePath
    if (
      !target ||
      (!target.probe.supportsSignIn && !target.probe.supportsSignOut && !supportsAcpStatus)
    )
      return c.json({ error: 'Authentication status is unavailable for this engine.' }, 409)
    return c.json(await engineAuthentication.status(target.probe, target.settings))
  })

  app.post('/api/settings/engines/:engine/sign-in', async (c) => {
    const engine = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!engine.success) return c.json({ error: 'Invalid engine.' }, 400)
    const requestedMode = EngineSignInModeSchema.optional().safeParse(c.req.query('mode'))
    if (!requestedMode.success) return c.json({ error: 'Invalid sign-in mode.' }, 400)
    const target = await authenticationTarget(engine.data)
    const mode = requestedMode.data ?? 'background'
    if (!target?.probe.signInMode || (mode === 'terminal' && !supportsEngineSignInTerminal())) {
      return c.json({ error: 'Sign-in is unavailable for this engine.' }, 409)
    }
    if (mode === 'background' && target.probe.signInMode === 'terminal')
      return c.json(terminalRequired, 409)
    const result = await engineAuthentication.startSignIn(target.probe, target.settings, mode)
    if (result === 'busy')
      return c.json({ error: 'An authentication operation is already running.' }, 409)
    if (result === 'failed')
      return c.json({ error: 'Could not start the engine sign-in flow.' }, 502)
    return c.json({ started: true, mode } satisfies StartEngineSignInResponse, 202)
  })

  app.post('/api/settings/engines/:engine/sign-out', async (c) => {
    const engine = EngineKindSchema.safeParse(c.req.param('engine'))
    if (!engine.success) return c.json({ error: 'Invalid engine.' }, 400)
    const requestedMode = EngineSignInModeSchema.optional().safeParse(c.req.query('mode'))
    if (!requestedMode.success) return c.json({ error: 'Invalid sign-out mode.' }, 400)
    const target = await authenticationTarget(engine.data)
    if (!target?.probe.signOutMode)
      return c.json({ error: 'Sign-out is unavailable for this engine.' }, 409)
    const mode = requestedMode.data ?? 'background'
    if (mode !== target.probe.signOutMode) {
      return target.probe.signOutMode === 'terminal'
        ? c.json(terminalRequired, 409)
        : c.json({ error: 'Terminal sign-out is unavailable for this engine.' }, 409)
    }
    const result = await engineAuthentication.signOut(target.probe, target.settings, mode)
    if (result.kind === 'completed') {
      return c.json({ status: result.status } satisfies EngineSignOutResponse)
    }
    if (result.kind === 'terminal-started')
      return c.json({ started: true, mode: 'terminal' } satisfies EngineSignOutResponse, 202)
    if (result.kind === 'busy')
      return c.json({ error: 'An authentication operation is already running.' }, 409)
    if (result.kind === 'timed-out') return c.json({ error: 'Engine sign-out timed out.' }, 504)
    return c.json({ error: 'The engine could not sign out.' }, 502)
  })
}
