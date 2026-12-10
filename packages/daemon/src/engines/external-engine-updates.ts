import { execFile, spawn } from 'node:child_process'
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type {
  EngineCliSettings,
  EngineProbeStatus,
  EngineSelectedVersionUpdate
} from '@cowoo/shared'
import { z } from 'zod'
import { readOfficialDownload } from './engine-download.js'

export type ManualUpdateReason = Extract<
  EngineSelectedVersionUpdate,
  { action: 'manual' }
>['reason']

type ExternalEngineUpdate =
  | { kind: 'manual'; reason: ManualUpdateReason }
  | {
      kind: 'claude-native'
      channel: 'stable' | 'latest'
      home: string
      minimumVersions: string[]
      identity: string[]
    }
  | { kind: 'codex-volta'; voltaHome: string; volta: string; identity: string[] }

const execFileAsync = promisify(execFile)
const claudeReleaseRoot =
  'https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases'
const stableVersion = /^\d+\.\d+\.\d+$/u
const claudeManagedDirectory = '/Library/Application Support/ClaudeCode'
const claudeSettingsSchema = z.object({
  autoUpdatesChannel: z.enum(['stable', 'latest']).optional(),
  minimumVersion: z.string().optional(),
  env: z.object({ DISABLE_UPDATES: z.string().optional() }).optional()
})
const voltaBinSchema = z.object({
  name: z.literal('codex'),
  package: z.literal('@openai/codex'),
  version: z.string().regex(stableVersion)
})

async function fileIdentity(path: string): Promise<string> {
  const info = await stat(path, { bigint: true })
  if (!info.isFile()) throw new Error('Expected an executable file.')
  return `${path}:${info.dev}:${info.ino}:${info.mtimeNs}:${info.size}`
}

async function claudeSettings(file: string) {
  try {
    return claudeSettingsSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw error
  }
}

async function hasAdditionalClaudePolicies() {
  try {
    return (await readdir(join(claudeManagedDirectory, 'managed-settings.d'))).some((name) =>
      name.endsWith('.json')
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

export async function inspectExternalEngineUpdate(
  probe: EngineProbeStatus,
  settings: EngineCliSettings
): Promise<ExternalEngineUpdate> {
  const { engine, executablePath, version } = probe
  if (process.platform !== 'darwin' || !executablePath || !version)
    return { kind: 'manual', reason: 'unknown-source' }
  const env = { ...process.env, ...settings.env }
  const home = env.HOME || homedir()
  if (!isAbsolute(home)) return { kind: 'manual', reason: 'source-conflict' }

  if (engine === 'claude') {
    const versions = join(home, '.local', 'share', 'claude', 'versions')
    if (dirname(executablePath) === versions) return { kind: 'manual', reason: 'fixed-version' }
    if (executablePath !== join(home, '.local', 'bin', 'claude'))
      return { kind: 'manual', reason: 'unknown-source' }
    try {
      const actualVersion = /^(\d+\.\d+\.\d+)(?: \(Claude Code\))?$/u.exec(version)?.[1]
      const actual = await realpath(executablePath)
      if (
        !actualVersion ||
        !(await lstat(executablePath)).isSymbolicLink() ||
        actual !== join(await realpath(versions), actualVersion) ||
        /(?:^|\s)--(?:settings|setting-sources)(?:=|\s|$)/u.test(settings.extraArgs)
      )
        return { kind: 'manual', reason: 'source-conflict' }

      const config = resolve(home, env.CLAUDE_CONFIG_DIR || '.claude')
      const user = await claudeSettings(join(config, 'settings.json'))
      if (await hasAdditionalClaudePolicies()) return { kind: 'manual', reason: 'source-conflict' }
      const managed = await claudeSettings(join(claudeManagedDirectory, 'managed-settings.json'))
      if (env.DISABLE_UPDATES || managed.env?.DISABLE_UPDATES || user.env?.DISABLE_UPDATES)
        return { kind: 'manual', reason: 'fixed-version' }
      const channel = managed.autoUpdatesChannel ?? user.autoUpdatesChannel ?? 'latest'
      return {
        kind: 'claude-native',
        home,
        channel,
        minimumVersions: [user.minimumVersion, managed.minimumVersion].filter(
          (minimum): minimum is string => Boolean(minimum)
        ),
        identity: [
          await fileIdentity(actual),
          config,
          JSON.stringify(user),
          JSON.stringify(managed)
        ]
      }
    } catch {
      return { kind: 'manual', reason: 'source-conflict' }
    }
  }

  if (engine === 'codex') {
    const voltaHome = env.VOLTA_HOME || join(home, '.volta')
    if (!isAbsolute(voltaHome)) return { kind: 'manual', reason: 'source-conflict' }
    if (executablePath.startsWith(join(voltaHome, 'tools', 'image') + '/'))
      return { kind: 'manual', reason: 'fixed-version' }
    if (executablePath !== join(voltaHome, 'bin', 'codex'))
      return { kind: 'manual', reason: 'unknown-source' }
    const volta = join(voltaHome, 'bin', 'volta')
    try {
      const shim = await realpath(join(voltaHome, 'bin', 'volta-shim'))
      if ((await realpath(executablePath)) !== shim)
        return { kind: 'manual', reason: 'source-conflict' }
      const record = voltaBinSchema.parse(
        JSON.parse(await readFile(join(voltaHome, 'tools', 'user', 'bins', 'codex.json'), 'utf8'))
      )
      const globalEntry = join(
        voltaHome,
        'tools',
        'image',
        'packages',
        record.package,
        'bin',
        'codex'
      )
      const { stdout } = await execFileAsync(volta, ['which', 'codex'], {
        cwd: tmpdir(),
        env: { ...env, VOLTA_HOME: voltaHome },
        timeout: 3_000,
        maxBuffer: 16_384
      })
      if (stdout.trim() !== globalEntry || version.replace(/^codex-cli /u, '') !== record.version)
        return { kind: 'manual', reason: 'source-conflict' }
      return {
        kind: 'codex-volta',
        voltaHome,
        volta,
        identity: [
          await fileIdentity(shim),
          await fileIdentity(volta),
          await fileIdentity(globalEntry)
        ]
      }
    } catch {
      return { kind: 'manual', reason: 'source-conflict' }
    }
  }
  return { kind: 'manual', reason: 'unknown-source' }
}

export async function readClaudeNativeRelease(channel: 'stable' | 'latest') {
  const response = await readOfficialDownload(`${claudeReleaseRoot}/${channel}`, 5_000)
  const version = (await response.text()).trim()
  return stableVersion.test(version) ? version : undefined
}

export function updateExternalEngine(
  source: Exclude<ExternalEngineUpdate, { kind: 'manual' }>,
  executablePath: string,
  version: string,
  settings: EngineCliSettings,
  signal: AbortSignal
): Promise<boolean> {
  const env = { ...process.env, ...settings.env }
  const isClaude = source.kind === 'claude-native'
  const command = isClaude ? executablePath : source.volta
  const args = isClaude ? ['update'] : ['install', `@openai/codex@${version}`]
  if (isClaude) {
    env['HOME'] = source.home
    env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'] = '1'
  } else env['VOLTA_HOME'] = source.voltaHome
  const child = spawn(command, args, {
    env,
    cwd: isClaude ? source.home : tmpdir(),
    stdio: 'ignore',
    signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
    killSignal: 'SIGKILL',
    windowsHide: true
  })
  return new Promise((complete) => {
    child.on('error', () => {})
    child.once('close', (code) => complete(code === 0 && !signal.aborted))
  })
}
