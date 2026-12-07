import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export async function resolveCliExecutable(
  defaultCommand: string,
  override?: string
): Promise<string | null> {
  const target = override?.trim() || defaultCommand
  if (target.includes('/') || target.includes('\\')) {
    return existsSync(target) ? target : null
  }
  const finder = process.platform === 'win32' ? 'where' : 'which'
  try {
    const { stdout } = await execFileAsync(finder, [target], { timeout: 3_000 })
    const first = stdout.trim().split(/\r?\n/)[0]?.trim()
    return first || null
  } catch {
    return null
  }
}
