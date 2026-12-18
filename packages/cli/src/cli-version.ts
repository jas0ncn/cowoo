import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

let cachedVersion: string | undefined

/**
 * Reads the CLI version from `@cowoo/cli/package.json`, which `scripts/bump-version.mjs`
 * keeps synchronized with the Cowoo app release version.
 */
export function resolveCliVersion(): string {
  if (cachedVersion) {
    return cachedVersion
  }

  const currentDir = dirname(fileURLToPath(import.meta.url))
  const pkgPath = resolve(currentDir, '..', 'package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown }

  if (typeof pkg.version !== 'string' || pkg.version.trim().length === 0) {
    throw new Error(`Missing version field in ${pkgPath}.`)
  }

  cachedVersion = pkg.version.trim()
  return cachedVersion
}
