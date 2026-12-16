import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const desktopRoot = resolve(import.meta.dirname, '..')

export function buildMacScreenHelper(output, arch = process.arch) {
  if (process.platform !== 'darwin') return
  const target = { arm64: 'arm64', x64: 'x86_64' }[arch]
  if (!target) throw new Error('Unsupported screen helper architecture')
  const sourceRoot = join(desktopRoot, 'native/macos')
  const sources = readdirSync(sourceRoot)
    .filter((name) => name.endsWith('.swift'))
    .toSorted()
    .map((name) => join(sourceRoot, name))
  if (
    existsSync(output) &&
    sources.every((path) => statSync(output).mtimeMs >= statSync(path).mtimeMs)
  )
    return
  const cache = join(desktopRoot, '.cache/screen-helper/modules', arch)
  mkdirSync(cache, { recursive: true })
  mkdirSync(dirname(output), { recursive: true })
  execFileSync(
    'xcrun',
    [
      'swiftc',
      '-parse-as-library',
      '-O',
      '-module-cache-path',
      cache,
      '-target',
      target + '-apple-macos13.0',
      ...sources,
      '-framework',
      'Vision',
      '-o',
      output
    ],
    { stdio: 'inherit' }
  )
}
