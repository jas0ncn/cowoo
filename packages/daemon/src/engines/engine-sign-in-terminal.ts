import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { EngineCliSettings, EngineKind } from '@cowoo/shared'

const execFileAsync = promisify(execFile)
const profileEnvironment = [
  'HOME',
  'USERPROFILE',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'TRAE_HOME',
  'TRAECLI_HOME',
  'GEMINI_CLI_HOME',
  'CURSOR_CLI_WINDOWS_CREDENTIAL_MANAGER',
  'NO_OPEN_BROWSER',
  'PI_CODING_AGENT_DIR'
]

function shellLiteral(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

async function openMacSignInTerminal(
  command: string,
  args: readonly string[],
  env: Record<string, string>,
  action: 'sign-in' | 'sign-out'
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-engine-sign-in-'))
  const entry = join(
    directory,
    action === 'sign-in' ? 'Engine Sign In.command' : 'Engine Sign Out.command'
  )
  const cleanup = () => rm(directory, { recursive: true, force: true })
  try {
    // Terminal owns the interactive input. The launcher contains only the command and profile paths.
    const script = [
      '#!/bin/sh',
      `/bin/rm -f -- ${shellLiteral(entry)}`,
      `/bin/rmdir -- ${shellLiteral(directory)}`,
      ...Object.entries(env).map(([key, value]) => `export ${key}=${shellLiteral(value)}`),
      `cd ${shellLiteral(homedir())} || exit 1`,
      `exec ${[command, ...args].map(shellLiteral).join(' ')}`,
      ''
    ].join('\n')
    await writeFile(entry, script, { mode: 0o700, flag: 'wx' })
    await execFileAsync('/usr/bin/open', ['-b', 'com.apple.Terminal', entry], { timeout: 10_000 })
  } catch (error) {
    await cleanup()
    throw error
  }
  setTimeout(() => void cleanup().catch(() => undefined), 60_000).unref()
}

export function supportsEngineSignInTerminal(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32'
}

export async function openEngineSignInTerminal(
  engine: EngineKind,
  { command, args }: { command: string; args: readonly string[] },
  settings: EngineCliSettings,
  action: 'sign-in' | 'sign-out' = 'sign-in'
): Promise<void> {
  const env: Record<string, string> = {}
  for (const name of profileEnvironment) {
    const value = settings.env[name] ?? process.env[name]
    if (value !== undefined) env[name] = value
  }
  if (command === process.execPath && process.env['ELECTRON_RUN_AS_NODE'] === '1') {
    env['ELECTRON_RUN_AS_NODE'] = '1'
  }
  if (engine === 'claude') env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'] = '1'
  if (engine === 'antigravity') env['AGY_CLI_DISABLE_AUTO_UPDATE'] = 'true'

  if (process.platform === 'darwin') {
    await openMacSignInTerminal(command, args, env, action)
    return
  }
  if (process.platform === 'win32') {
    const powershell = join(
      process.env['SystemRoot'] ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    // A separate visible console also gives Node-based CLI entry points interactive stdin.
    const provider = [
      '$invocation = $env:COWOO_ENGINE_SIGN_IN_INVOCATION | ConvertFrom-Json',
      'Remove-Item Env:COWOO_ENGINE_SIGN_IN_INVOCATION',
      '$providerArgs = @($invocation.args)',
      '& $invocation.command @providerArgs'
    ].join('\n')
    const providerCommand = Buffer.from(provider, 'utf16le').toString('base64')
    const consoleArgs = `-NoLogo -NoProfile -NoExit -EncodedCommand ${providerCommand}`
    const script = `Start-Process -ErrorAction Stop -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList '${consoleArgs}'`
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    await execFileAsync(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        cwd: homedir(),
        env: {
          ...process.env,
          ...env,
          COWOO_ENGINE_SIGN_IN_INVOCATION: JSON.stringify({ command, args })
        },
        timeout: 10_000,
        windowsHide: true
      }
    )
    return
  }
  throw new Error('Engine sign-in is unavailable on this platform.')
}
