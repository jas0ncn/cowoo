import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { delimiter, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { CowooPaths } from '../paths/cowoo-paths.js'

const require = createRequire(import.meta.url)

export function resolveCowooCliBinDir(paths: CowooPaths): string {
  return join(paths.rootDir, 'bin')
}

export function resolveCowooCliBinPath(): string {
  const pkgPath = require.resolve('@cowoo/cli/package.json')
  return join(dirname(pkgPath), 'dist', 'bin.js')
}

function quotePosixShellArg(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

function buildLauncherScript(
  execPath: string,
  cliBinPath: string,
  platform: NodeJS.Platform
): string {
  if (platform === 'win32') {
    return `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${execPath}" "${cliBinPath}" %*\r\n`
  }

  return `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quotePosixShellArg(execPath)} ${quotePosixShellArg(cliBinPath)} "$@"\n`
}

export interface EnsureCowooCliLauncherOptions {
  readonly execPath?: string
  readonly cliBinPath?: string
  readonly platform?: NodeJS.Platform
}

/**
 * Installs an executable `cowoo` shim under `<cowooHome>/bin/` pointing to the staged `@cowoo/cli`
 * entrypoint so agent subshells and local operators can invoke `cowoo` consistently.
 */
export async function ensureCowooCliLauncher(
  paths: CowooPaths,
  options: EnsureCowooCliLauncherOptions = {}
): Promise<string> {
  const platform = options.platform ?? process.platform
  const execPath = options.execPath ?? process.execPath
  const cliBinPath = options.cliBinPath ?? resolveCowooCliBinPath()
  const binDir = resolveCowooCliBinDir(paths)
  const fileName = platform === 'win32' ? 'cowoo.cmd' : 'cowoo'
  const targetPath = join(binDir, fileName)
  const stagedPath = join(binDir, `.cowoo-launcher-${randomUUID()}`)
  const script = buildLauncherScript(execPath, cliBinPath, platform)

  await mkdir(binDir, { recursive: true })

  try {
    await writeFile(stagedPath, script, { encoding: 'utf8', mode: 0o755 })
    if (platform !== 'win32') {
      await chmod(stagedPath, 0o755)
    }

    await rename(stagedPath, targetPath)
  } finally {
    await rm(stagedPath, { force: true })
  }

  return targetPath
}

export interface AgentCliEnvInput {
  readonly daemonUrl: string
  readonly turnToken?: string
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
  readonly baseEnv?: Record<string, string>
  readonly inheritedPath?: string
}

/**
 * Prepends `<cowooHome>/bin` to PATH and injects scoped turn credentials (never the master token)
 * plus non-authoritative ID hints for agent subprocesses.
 */
export function buildAgentCliEnv(
  paths: CowooPaths,
  input: AgentCliEnvInput
): Record<string, string> {
  const binDir = resolveCowooCliBinDir(paths)
  const currentPath = input.baseEnv?.['PATH'] ?? input.inheritedPath ?? process.env['PATH'] ?? ''
  const nextPath = currentPath ? `${binDir}${delimiter}${currentPath}` : binDir

  return {
    ...input.baseEnv,
    PATH: nextPath,
    COWOO_DAEMON_URL: input.daemonUrl,
    ...(input.turnToken ? { COWOO_TURN_TOKEN: input.turnToken } : {}),
    COWOO_PROJECT_ID: input.projectId,
    COWOO_THREAD_ID: input.threadId,
    COWOO_AGENT_ID: input.agentId
  }
}
