import { execFile, spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type {
  EngineCliSettings,
  EngineProbeStatus,
  EngineSignInMode,
  EngineSignInStatusResponse
} from '@cowoo/shared'
import { splitCliArgs } from './cli-arg-parser.js'
import { engineExecutableCommand, engineProcessEnvironment } from './engine-executable-command.js'
import { JsonRpcRequestError, JsonRpcStdioClient } from './jsonrpc-stdio-client.js'
import { traeConfigArgs } from './trae-cli-args.js'

type Status = EngineSignInStatusResponse['status']
export type EngineAuthCommandResult = 'completed' | 'failed' | 'interrupted'

const codexAuthOptions = ['-c', 'features.memories=false'] as const
const traeAuthOptions = ['-c', 'features.memories=false'] as const

export function engineSignInArgs(probe: EngineProbeStatus): readonly string[] | undefined {
  if (!probe.available || !probe.executablePath) return
  switch (probe.engine) {
    case 'claude':
    case 'opencode':
      return ['auth', 'login']
    case 'codex':
      return [...codexAuthOptions, 'login']
    case 'trae':
      return [...traeAuthOptions, 'login']
    case 'cursor':
      return ['login']
    case 'antigravity':
    case 'codebuddy':
      return []
    case 'pi':
      return ['--no-session']
  }
}

export function engineSignInMode(
  probe: EngineProbeStatus,
  settings: EngineCliSettings
): EngineSignInMode | undefined {
  if (!engineSignInArgs(probe)) return
  switch (probe.engine) {
    case 'antigravity':
      return hasAntigravityAcpProfile(settings) ? undefined : 'terminal'
    case 'claude':
    case 'codex':
      return 'background'
    case 'cursor':
      return (settings.env['NO_OPEN_BROWSER'] ?? process.env['NO_OPEN_BROWSER'])
        ? 'terminal'
        : 'background'
    default:
      return 'terminal'
  }
}

function engineSignOutArgs(probe: EngineProbeStatus): readonly string[] | undefined {
  if (!probe.available || !probe.executablePath) return
  switch (probe.engine) {
    case 'claude':
      return ['auth', 'logout']
    case 'codex':
      return [...codexAuthOptions, 'logout']
    case 'trae':
      return [...traeAuthOptions, 'logout']
    case 'cursor':
      return ['logout']
  }
}

export function engineSignOutMode(
  probe: EngineProbeStatus,
  settings: EngineCliSettings
): EngineSignInMode | undefined {
  if (!probe.available || !probe.executablePath) return
  if (probe.engine === 'antigravity')
    return hasAntigravityAcpProfile(settings) ? undefined : 'terminal'
  if (engineSignOutArgs(probe)) return 'background'
}

export function engineTerminalSignOutCommand(
  probe: EngineProbeStatus,
  settings: EngineCliSettings
) {
  if (engineSignOutMode(probe, settings) !== 'terminal' || !probe.executablePath) return
  return engineExecutableCommand(probe.executablePath, [])
}

function hasAntigravityAcpProfile(settings: EngineCliSettings): boolean {
  // The interactive CLI has no equivalents for ACP profile-directory flags.
  const configEnv = ['ANTIGRAVITY_GEMINI_DIR', 'ANTIGRAVITY_APP_DATA_DIR']
  return (
    authProfileArgs('antigravity', settings.extraArgs).length > 0 ||
    configEnv.some((key) => Boolean(settings.env[key] ?? process.env[key]))
  )
}

function authProfileArgs(engine: EngineProbeStatus['engine'], extra: string): string[] {
  if (engine !== 'antigravity' && engine !== 'pi') return []
  const profiles: string[] = []
  const flags =
    engine === 'antigravity'
      ? /^--(?:gemini[-_]dir|app[-_]data[-_]dir|cli_dir_name)$/
      : /^--agent-dir$/
  const extraArgs = splitCliArgs(extra)
  for (const [index, option] of extraArgs.entries()) {
    const separator = option.indexOf('=')
    const flag = separator === -1 ? option : option.slice(0, separator)
    if (!flags.test(flag)) continue
    const directory = separator === -1 ? extraArgs[index + 1] : option.slice(separator + 1)
    if (directory && !directory.startsWith('--')) profiles.push(flag, directory)
  }
  return profiles
}

function codexAuthProfileArgs(extra: string): string[] {
  const profiles: string[] = []
  const args = splitCliArgs(extra)
  for (const [index, argument] of args.entries()) {
    const separator = argument.indexOf('=')
    const flag = separator === -1 ? argument : argument.slice(0, separator)
    const value = separator === -1 ? args[index + 1] : argument.slice(separator + 1)
    if (!value || value.startsWith('-')) continue
    if (flag === '-p' || flag === '--profile') profiles.push('--profile', value)
    if (flag === '-c' || flag === '--config') {
      const store =
        /^cli_auth_credentials_store\s*=\s*["']?(file|keyring|auto|ephemeral)["']?$/u.exec(value)
      if (store?.[1]) profiles.push('-c', `cli_auth_credentials_store="${store[1]}"`)
    }
  }
  return profiles
}

function authInvocation(
  engine: EngineProbeStatus['engine'],
  executable: string,
  args: readonly string[],
  settings: EngineCliSettings
) {
  if (engine === 'trae') {
    return engineExecutableCommand(executable, [
      ...args,
      ...traeConfigArgs(settings.extraArgs, args.includes('login'))
    ])
  }
  const prefix = engine === 'codex' ? codexAuthProfileArgs(settings.extraArgs) : []
  return engineExecutableCommand(executable, [
    ...prefix,
    ...args,
    ...authProfileArgs(engine, settings.extraArgs)
  ])
}

export function engineSignInCommand(probe: EngineProbeStatus, settings: EngineCliSettings) {
  const args = engineSignInArgs(probe)
  if (!args || !probe.executablePath) return
  if (probe.engine === 'antigravity') {
    if (hasAntigravityAcpProfile(settings)) return
    return engineExecutableCommand(probe.executablePath, args)
  }
  return authInvocation(probe.engine, probe.executablePath, args, settings)
}

function createAntigravityAuthClient(executable: string, settings: EngineCliSettings) {
  return new JsonRpcStdioClient(
    executable,
    ['acp', ...authProfileArgs('antigravity', settings.extraArgs)],
    {
      cwd: homedir(),
      env: { ...settings.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }
    }
  )
}

function initializeAntigravityAuth(client: JsonRpcStdioClient, signal: AbortSignal) {
  return client.request('initialize', { protocolVersion: 1, clientCapabilities: {} }, signal)
}

function engineAuthEnvironment(engine: EngineProbeStatus['engine'], settings: EngineCliSettings) {
  const env = engineProcessEnvironment(settings.env)
  if (engine === 'claude') env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
  return env
}

async function runAuthCommand(
  invocation: { command: string; args: string[] },
  env: NodeJS.ProcessEnv,
  signal: AbortSignal
): Promise<EngineAuthCommandResult> {
  if (signal.aborted) return 'interrupted'
  const child = spawn(invocation.command, invocation.args, {
    cwd: homedir(),
    env,
    signal,
    killSignal: 'SIGKILL',
    stdio: 'ignore',
    windowsHide: true
  })
  return new Promise<EngineAuthCommandResult>((resolve) => {
    // Wait for close on both spawn failure and cancellation before clearing the operation.
    child.on('error', () => {})
    child.once('close', (code) => {
      resolve(signal.aborted ? 'interrupted' : code === 0 ? 'completed' : 'failed')
    })
  })
}

export async function runEngineBackgroundSignIn(
  probe: EngineProbeStatus,
  settings: EngineCliSettings,
  signal: AbortSignal
): Promise<EngineAuthCommandResult> {
  if (engineSignInMode(probe, settings) !== 'background' || !probe.executablePath) return 'failed'
  if (signal.aborted) return 'interrupted'
  const invocation = engineSignInCommand(probe, settings)
  if (!invocation) return 'failed'
  return runAuthCommand(invocation, engineAuthEnvironment(probe.engine, settings), signal)
}

export async function runEngineSignOut(
  probe: EngineProbeStatus,
  settings: EngineCliSettings,
  signal: AbortSignal
): Promise<EngineAuthCommandResult> {
  const args = engineSignOutArgs(probe)
  if (!args || !probe.executablePath) return 'failed'
  return runAuthCommand(
    authInvocation(probe.engine, probe.executablePath, args, settings),
    engineAuthEnvironment(probe.engine, settings),
    signal
  )
}

async function antigravitySignInStatus(
  executable: string,
  settings: EngineCliSettings,
  signal: AbortSignal
): Promise<Status> {
  const cwd = await mkdtemp(join(tmpdir(), 'cowoo-agy-auth-'))
  try {
    const client = createAntigravityAuthClient(executable, settings)
    let initialized = false
    try {
      await initializeAntigravityAuth(client, signal)
      initialized = true
      const result = await client.request<{ sessions?: unknown[] }>('session/list', { cwd }, signal)
      return Array.isArray(result?.sessions) ? 'signed-in' : 'unknown'
    } catch (error) {
      return initialized &&
        error instanceof JsonRpcRequestError &&
        error.rpcCode === -32000 &&
        /: Authentication required\.?$/iu.test(error.message)
        ? 'signed-out'
        : 'unknown'
    } finally {
      await client.closeAndWait()
    }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function traeAppServerSignInStatus(
  executable: string,
  settings: EngineCliSettings,
  signal: AbortSignal
): Promise<Status> {
  const client = new JsonRpcStdioClient(
    executable,
    ['app-server', '-c', 'features.memories=false', ...traeConfigArgs(settings.extraArgs)],
    { cwd: homedir(), env: settings.env }
  )
  try {
    await client.request(
      'initialize',
      {
        clientInfo: { name: 'cowoo', title: 'Cowoo', version: '0.1.0' },
        capabilities: { experimentalApi: true }
      },
      signal
    )
    client.notify('initialized')
    const result = await client.request<{
      account?: unknown
      requiresAuth?: boolean
      requiresOpenaiAuth?: boolean
    }>('account/read', {}, signal)
    if (result?.account != null) return 'signed-in'
    if (result?.account === null && (result.requiresAuth || result.requiresOpenaiAuth))
      return 'signed-out'
    return 'unknown'
  } catch {
    return 'unknown'
  } finally {
    await client.closeAndWait()
  }
}

function statusFromOutput(
  engine: EngineProbeStatus['engine'],
  output: string,
  successful: boolean
): Status {
  if (engine === 'codex') {
    if (successful) return 'signed-in'
    return /^Not logged in\.?$/imu.test(stripVTControlCharacters(output)) ? 'signed-out' : 'unknown'
  }
  try {
    const parsed = JSON.parse(output)
    const authenticated = engine === 'claude' ? parsed.loggedIn : parsed.isAuthenticated
    if (authenticated === false) return 'signed-out'
    if (successful && authenticated === true) return 'signed-in'
  } catch {}
  return 'unknown'
}

export async function readEngineSignInStatus(
  probe: EngineProbeStatus,
  settings: EngineCliSettings,
  cancellation?: AbortSignal
): Promise<Status> {
  const { engine, executablePath } = probe
  if (!engineSignInArgs(probe) || !executablePath || cancellation?.aborted) return 'unknown'
  if (engine === 'codebuddy' || engine === 'opencode' || engine === 'pi') return 'unknown'
  const deadline = AbortSignal.timeout(8_000)
  const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline
  if (engine === 'antigravity') return antigravitySignInStatus(executablePath, settings, signal)
  if (engine === 'trae') return traeAppServerSignInStatus(executablePath, settings, signal)

  const args =
    engine === 'claude'
      ? ['auth', 'status']
      : engine === 'codex'
        ? [...codexAuthOptions, 'login', 'status']
        : ['status', '--format', 'json']
  const env = engineAuthEnvironment(engine, settings)
  const invocation = authInvocation(engine, executablePath, args, settings)
  return new Promise<Status>((resolve) => {
    const child = execFile(
      invocation.command,
      invocation.args,
      { cwd: homedir(), env, signal, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) {
          resolve(statusFromOutput(engine, stdout || stderr, true))
          return
        }
        const failed = error as { code?: unknown; stdout?: string; stderr?: string }
        if (typeof failed.code !== 'number') resolve('unknown')
        else resolve(statusFromOutput(engine, failed.stdout || failed.stderr || '', false))
      }
    )
    // execFile ignores killSignal, so an aborted probe would leave the CLI running.
    signal.addEventListener('abort', () => child.kill('SIGKILL'), { once: true })
  })
}
