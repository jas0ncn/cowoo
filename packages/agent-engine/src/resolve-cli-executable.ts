import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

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
        .sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path))[0]?.path ?? null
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
    return existsSync(target) ? target : null
  }
  const finder =
    process.platform === 'win32'
      ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe')
      : 'which'
  try {
    const { stdout } = await execFileAsync(finder, [target], {
      timeout: 3_000,
      env: { ...process.env, ...env }
    })
    const first = stdout.trim().split(/\r?\n/)[0]?.trim()
    if (first) return first
  } catch {}
  if (process.platform === 'win32' && !override?.trim() && defaultCommand === 'codex') {
    return resolveWindowsCodex(process.env.LOCALAPPDATA)
  }
  return null
}
