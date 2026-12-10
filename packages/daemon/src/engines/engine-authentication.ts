import { createHash } from 'node:crypto'
import {
  engineSignInCommand,
  engineSignInMode,
  engineSignOutMode,
  engineTerminalSignOutCommand,
  readEngineSignInStatus,
  runEngineBackgroundSignIn,
  runEngineSignOut
} from '@cowoo/agent-engine'
import type {
  EngineCliSettings,
  EngineKind,
  EngineProbeStatus,
  EngineSignInMode,
  EngineSignInStatusResponse
} from '@cowoo/shared'
import {
  openEngineSignInTerminal,
  supportsEngineSignInTerminal
} from './engine-sign-in-terminal.js'

const SIGN_IN_TIMEOUT_MS = 5 * 60_000
const SIGN_OUT_TIMEOUT_MS = 15_000

export function engineAuthenticationCapabilities(
  probe: EngineProbeStatus,
  settings: EngineCliSettings
): Partial<EngineProbeStatus> {
  const terminalAvailable = supportsEngineSignInTerminal()
  const signIn = engineSignInMode(probe, settings)
  const signOut = engineSignOutMode(probe, settings)
  const signInMode = signIn === 'terminal' && !terminalAvailable ? undefined : signIn
  const signOutMode = signOut === 'terminal' && !terminalAvailable ? undefined : signOut
  const signInTerminalReason =
    signInMode === 'terminal'
      ? probe.engine === 'cursor'
        ? 'browser-disabled'
        : 'provider-interaction'
      : undefined
  return {
    supportsSignIn: signInMode !== undefined,
    signInMode,
    signInTerminalReason,
    supportsSignOut: signOutMode !== undefined,
    signOutMode,
    signOutTerminalReason: signOutMode === 'terminal' ? 'provider-interaction' : undefined
  }
}

function authProfile(probe: EngineProbeStatus, settings: EngineCliSettings): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        probe.executablePath,
        settings.extraArgs,
        Object.entries(settings.env).toSorted(([first], [second]) => first.localeCompare(second))
      ])
    )
    .digest('hex')
}

type StartResult = 'started' | 'busy' | 'failed'
type SignOutResult =
  | { kind: 'completed'; status: EngineSignInStatusResponse['status'] }
  | { kind: 'terminal-started' | 'busy' | 'failed' | 'timed-out' }
type BrowserSignIn =
  | { profile: string; status: 'running'; cancellation: AbortController }
  | { profile: string; status: 'failed' }

export class EngineAuthentication {
  private readonly shutdown = new AbortController()
  private readonly active = new Map<EngineKind, Promise<unknown>>()
  private readonly browserSignIns = new Map<EngineKind, BrowserSignIn>()

  constructor(private readonly acquireEngineUse?: (engine: EngineKind) => () => void) {}

  async stop(): Promise<void> {
    this.shutdown.abort()
    await Promise.allSettled(this.active.values())
  }

  async status(
    probe: EngineProbeStatus,
    settings: EngineCliSettings
  ): Promise<EngineSignInStatusResponse> {
    const signIn = this.browserSignIns.get(probe.engine)
    const operation = signIn?.profile === authProfile(probe, settings) ? signIn.status : undefined
    if (operation === 'running') return { status: 'unknown', signInOperation: 'running' }
    const status = await this.readStatus(probe, settings)
    if (operation === 'failed' && status !== 'signed-in')
      return { status, signInOperation: 'failed' }
    return { status }
  }

  async startSignIn(
    probe: EngineProbeStatus,
    settings: EngineCliSettings,
    mode: EngineSignInMode
  ): Promise<StartResult> {
    const { engine } = probe
    if (mode === 'terminal') {
      const invocation = engineSignInCommand(probe, settings)
      if (!invocation) return 'failed'
      const browserSignIn = this.browserSignIns.get(engine)
      if (browserSignIn?.status === 'running') {
        browserSignIn.cancellation.abort()
        await this.active.get(engine)
      }
      const task = this.runExclusive(engine, async (): Promise<StartResult> => {
        this.browserSignIns.delete(engine)
        try {
          await openEngineSignInTerminal(engine, invocation, settings)
          return 'started'
        } catch {
          return 'failed'
        }
      })
      return task ?? 'busy'
    }

    const task = this.runExclusive(engine, async () => {
      const profile = authProfile(probe, settings)
      const cancellation = new AbortController()
      this.browserSignIns.set(engine, { profile, status: 'running', cancellation })
      const signal = AbortSignal.any([
        this.shutdown.signal,
        cancellation.signal,
        AbortSignal.timeout(SIGN_IN_TIMEOUT_MS)
      ])
      const result = await runEngineBackgroundSignIn(probe, settings, signal).catch(() => 'failed')
      const status =
        result === 'completed' ? await this.readStatus(probe, settings, signal) : 'unknown'
      if (status === 'signed-in' || cancellation.signal.aborted || this.shutdown.signal.aborted) {
        this.browserSignIns.delete(engine)
      } else {
        this.browserSignIns.set(engine, { profile, status: 'failed' })
      }
    })
    return task ? 'started' : 'busy'
  }

  async signOut(
    probe: EngineProbeStatus,
    settings: EngineCliSettings,
    mode: EngineSignInMode
  ): Promise<SignOutResult> {
    const task = this.runExclusive(probe.engine, async (): Promise<SignOutResult> => {
      if (mode === 'terminal') {
        const terminal = engineTerminalSignOutCommand(probe, settings)
        if (!terminal) return { kind: 'failed' }
        try {
          await openEngineSignInTerminal(probe.engine, terminal, settings, 'sign-out')
          this.browserSignIns.delete(probe.engine)
          return { kind: 'terminal-started' }
        } catch {
          return { kind: 'failed' }
        }
      }
      const signal = AbortSignal.any([
        this.shutdown.signal,
        AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS)
      ])
      const result = await runEngineSignOut(probe, settings, signal).catch(() => 'failed')
      if (result === 'interrupted') return { kind: 'timed-out' }
      if (result !== 'completed') return { kind: 'failed' }
      this.browserSignIns.delete(probe.engine)
      return { kind: 'completed', status: await this.readStatus(probe, settings, signal) }
    })
    return task ?? { kind: 'busy' }
  }

  private async readStatus(
    probe: EngineProbeStatus,
    settings: EngineCliSettings,
    signal = this.shutdown.signal
  ) {
    return readEngineSignInStatus(probe, settings, signal).catch(() => 'unknown' as const)
  }

  private runExclusive<T>(engine: EngineKind, action: () => Promise<T>): Promise<T> | undefined {
    if (this.shutdown.signal.aborted || this.active.has(engine)) return
    let release: (() => void) | undefined
    try {
      release = this.acquireEngineUse?.(engine)
    } catch {
      return
    }
    const task = Promise.resolve()
      .then(action)
      .finally(() => {
        this.active.delete(engine)
        release?.()
      })
    this.active.set(engine, task)
    return task
  }
}
