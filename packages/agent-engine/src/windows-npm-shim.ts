import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const NODE_COMMAND =
  /(?:^|&\s*)(?:"?%_prog%"?|node(?:\.exe)?|"%~dp0[\\/]node\.exe")\s+"(?:%dp0%|%~dp0)[\\/]?([^"\r\n%]+)"\s+%\*\s*$/i

// Resolve npm's static bin entry without evaluating the batch script or passing arguments to a shell.
export async function resolveWindowsNpmShim(shim: string): Promise<string | null> {
  try {
    const info = await stat(shim)
    if (!info.isFile() || info.size > 16_384) return null
    const root = dirname(shim)
    const modules =
      basename(root).toLowerCase() === '.bin' ? dirname(root) : join(root, 'node_modules')
    const text = await readFile(shim, 'utf8')
    const targets = new Set(
      text.split(/\r?\n/).flatMap((line) => {
        const target = NODE_COMMAND.exec(line.trim())?.[1]
        return target ? [resolve(root, target)] : []
      })
    )
    if (targets.size !== 1) return null
    const target = targets.values().next().value
    if (!target) return null
    const path = relative(modules, target)
    if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) return null
    const parts = path.split(sep)
    const packageDepth = parts[0]?.startsWith('@') ? 2 : 1
    if (parts.length <= packageDepth) return null
    const packageRoot = join(modules, ...parts.slice(0, packageDepth))
    const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8')) as {
      name?: string
      bin?: string | Record<string, string>
    }
    const name = basename(shim, extname(shim)).toLowerCase()
    const bin =
      typeof manifest.bin === 'string'
        ? manifest.name?.split('/').at(-1)?.toLowerCase() === name && manifest.bin
        : manifest.bin?.[name]
    if (typeof bin !== 'string' || relative(resolve(packageRoot, bin), target)) return null
    const realRoot = await realpath(packageRoot)
    const executable = await realpath(target)
    const entry = relative(realRoot, executable)
    if (!entry || isAbsolute(entry) || entry === '..' || entry.startsWith('..' + sep)) return null
    return (await stat(executable)).isFile() ? executable : null
  } catch {
    return null
  }
}
