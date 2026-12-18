import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, extname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { resolveWindowsNpmShim } from './windows-npm-shim.js'

const execFileAsync = promisify(execFile)

async function resolveCliPath(path: string): Promise<string | null> {
  const extension = extname(path).toLowerCase()
  if (process.platform === 'win32') {
    if (extension === '.cmd') return resolveWindowsNpmShim(path)
    if (extension === '.bat' || extension === '.ps1') return null
  }
  return (await stat(path).catch(() => null))?.isFile() ? path : null
}

function windowsSearchPath(env: NodeJS.ProcessEnv): string | undefined {
  return Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1]
}

async function resolveWindowsCommand(command: string, env?: Record<string, string>) {
  const searchPath = (env && windowsSearchPath(env)) ?? windowsSearchPath(process.env) ?? ''
  const extensions = extname(command) ? [''] : ['.exe', '.com', '.cmd']
  for (const value of searchPath.split(delimiter)) {
    const directory = value.trim().replace(/^"(.*)"$/, '$1')
    if (!isAbsolute(directory)) continue
    for (const extension of extensions) {
      const found = await resolveCliPath(join(directory, command + extension))
      if (found) return found
    }
  }
  return null
}

async function resolveWindowsCodex(localAppData: string | undefined): Promise<string | null> {
  if (!localAppData) return null
  const directory = join(localAppData, 'OpenAI', 'Codex', 'bin')
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    const candidates = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory())
        .map(async (entry) => {
          const path = join(directory, entry.name, 'codex.exe')
          try {
            const info = await stat(path)
            return info.isFile() ? { path, modified: info.mtimeMs } : null
          } catch {
            return null
          }
        })
    )
    return (
      candidates
        .filter((candidate) => candidate !== null)
        .toSorted((a, b) => b.modified - a.modified || a.path.localeCompare(b.path))[0]?.path ??
      null
    )
  } catch {
    return null
  }
}

export async function resolveCliExecutable(
  defaultCommand: string,
  override?: string,
  env?: Record<string, string>
): Promise<string | null> {
  const target = override?.trim() || defaultCommand
  if (target.includes('/') || target.includes('\\')) {
    return resolveCliPath(resolve(target))
  }
  if (!target || target === '.' || target === '..') return null
  if (process.platform === 'win32') {
    if (target.includes(':')) return null
    const found = await resolveWindowsCommand(target, env)
    if (found || override?.trim()) return found
    if (defaultCommand === 'codex') {
      return resolveWindowsCodex(process.env.LOCALAPPDATA)
    }

    if (defaultCommand === 'opencode') {
      return resolveCliPath(join(homedir(), '.opencode', 'bin', 'opencode.exe'))
    }

    return null
  }
  try {
    const { stdout } = await execFileAsync('which', [target], {
      timeout: 3_000,
      env: { ...process.env, ...env }
    })
    const first = stdout.trim().split(/\r?\n/)[0]?.trim()
    if (first) return first
  } catch {}

  if (!override?.trim() && defaultCommand === 'opencode') {
    return resolveCliPath(join(homedir(), '.opencode', 'bin', 'opencode'))
  }

  return null
}
