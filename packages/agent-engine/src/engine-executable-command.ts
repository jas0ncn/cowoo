import { closeSync, constants, existsSync, openSync, readSync } from 'node:fs'
import { delimiter, dirname, extname, isAbsolute, join } from 'node:path'

function hasNodeShebang(path: string): boolean {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)
    try {
      const first = Buffer.alloc(128)
      const length = readSync(fd, first)
      return /^#!\s*(?:\/usr\/bin\/env\s+node|[^\r\n]*[/\\]node(?:\.exe)?)\r?\n/.test(
        first.toString('utf8', 0, length)
      )
    } finally {
      closeSync(fd)
    }
  } catch {
    return false
  }
}

export function engineExecutableCommand(
  executable: string,
  args: readonly string[],
  nodeExecutable?: string
): { command: string; args: string[] } {
  const extension = extname(executable).toLowerCase()
  if (
    isAbsolute(executable) &&
    (['.js', '.mjs', '.cjs'].includes(extension) || (!extension && hasNodeShebang(executable)))
  ) {
    const vendorNode = join(dirname(executable), 'node.exe')
    const command =
      nodeExecutable ??
      (process.platform === 'win32' && existsSync(vendorNode) ? vendorNode : process.execPath)
    return { command, args: [executable, ...args] }
  }
  return { command: executable, args: [...args] }
}

export function engineProcessEnvironment(
  overrides?: Record<string, string>,
  nodeExecutable?: string
): NodeJS.ProcessEnv {
  const env = { ...process.env, ...overrides }
  const windows = process.platform === 'win32'
  if (!nodeExecutable && !windows) return env
  const isPath = (key: string) => (windows ? key.toUpperCase() : key) === 'PATH'
  const overriddenPath = Object.entries(overrides ?? {}).find(([key]) => isPath(key))?.[1]
  const inheritedPath = Object.entries(process.env).find(([key]) => isPath(key))?.[1]
  for (const key of Object.keys(env)) {
    const name = windows ? key.toUpperCase() : key
    if (name === 'PATH' || (nodeExecutable && name === 'ELECTRON_RUN_AS_NODE')) delete env[key]
  }
  const searchPath = overriddenPath ?? inheritedPath
  if (nodeExecutable)
    env.PATH = [dirname(nodeExecutable), searchPath].filter(Boolean).join(delimiter)
  else if (searchPath !== undefined) env.PATH = searchPath
  return env
}
