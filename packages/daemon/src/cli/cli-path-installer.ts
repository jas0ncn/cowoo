import { existsSync } from 'node:fs'
import { lstat, mkdir, readlink, symlink, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { ensureCowooCliLauncher, resolveCowooCliBinDir } from './cowoo-cli-launcher.js'

export interface GlobalCliInstallStatus {
  readonly launcherPath: string
  readonly launcherExists: boolean
  readonly globalLinkPath: string | null
  readonly installed: boolean
  readonly conflict: boolean
  readonly platform: NodeJS.Platform
}

export interface GlobalCliInstallOptions {
  readonly platform?: NodeJS.Platform
  readonly targetDir?: string
  readonly execPath?: string
  readonly cliBinPath?: string
}

function defaultGlobalBinDir(platform: NodeJS.Platform): string | null {
  if (platform === 'win32') {
    return null
  }

  return join(homedir(), '.local', 'bin')
}

async function resolveLinkState(
  globalLinkPath: string,
  expectedTarget: string
): Promise<{ installed: boolean; conflict: boolean }> {
  try {
    const stat = await lstat(globalLinkPath)
    if (!stat.isSymbolicLink()) {
      return { installed: false, conflict: true }
    }

    const linkTarget = resolve(await readlink(globalLinkPath))
    if (linkTarget === resolve(expectedTarget)) {
      return { installed: true, conflict: false }
    }

    return { installed: false, conflict: true }
  } catch {
    return { installed: false, conflict: false }
  }
}

export async function inspectGlobalCliInstall(
  paths: CowooPaths,
  options: GlobalCliInstallOptions = {}
): Promise<GlobalCliInstallStatus> {
  const platform = options.platform ?? process.platform
  const launcherName = platform === 'win32' ? 'cowoo.cmd' : 'cowoo'
  const launcherPath = join(resolveCowooCliBinDir(paths), launcherName)
  const launcherExists = existsSync(launcherPath)
  const targetDir = options.targetDir ?? defaultGlobalBinDir(platform)

  if (!targetDir) {
    return {
      launcherPath,
      launcherExists,
      globalLinkPath: null,
      installed: false,
      conflict: false,
      platform
    }
  }

  const globalLinkPath = join(targetDir, launcherName)
  const { installed, conflict } = await resolveLinkState(globalLinkPath, launcherPath)

  return {
    launcherPath,
    launcherExists,
    globalLinkPath,
    installed,
    conflict,
    platform
  }
}

/**
 * Ensures `<cowooHome>/bin/cowoo` exists and symlinks it into `~/.local/bin/cowoo` (or `targetDir`)
 * on POSIX platforms without modifying user shell profiles. Refuses to overwrite unrelated files.
 */
export async function installGlobalCliSymlink(
  paths: CowooPaths,
  options: GlobalCliInstallOptions = {}
): Promise<GlobalCliInstallStatus> {
  const platform = options.platform ?? process.platform
  const launcherPath = await ensureCowooCliLauncher(paths, {
    platform,
    execPath: options.execPath,
    cliBinPath: options.cliBinPath
  })

  const targetDir = options.targetDir ?? defaultGlobalBinDir(platform)
  if (!targetDir) {
    return {
      launcherPath,
      launcherExists: true,
      globalLinkPath: null,
      installed: false,
      conflict: false,
      platform
    }
  }

  await mkdir(targetDir, { recursive: true })
  const globalLinkPath = join(targetDir, 'cowoo')
  const state = await resolveLinkState(globalLinkPath, launcherPath)

  if (state.conflict) {
    throw new Error(`Refusing to overwrite existing non-Cowoo file at ${globalLinkPath}.`)
  }

  if (!state.installed) {
    await unlink(globalLinkPath).catch(() => {})
    await symlink(launcherPath, globalLinkPath)
  }

  return {
    launcherPath,
    launcherExists: true,
    globalLinkPath,
    installed: true,
    conflict: false,
    platform
  }
}
