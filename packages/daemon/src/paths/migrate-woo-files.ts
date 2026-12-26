import { lstat, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveCowooPaths } from './cowoo-paths.js'

export type { CowooPaths } from './cowoo-paths.js'
export async function prepareDaemonPaths(home?: string) {
  const paths = resolveCowooPaths(home)
  for (const suffix of ['-settings.json', '']) {
    const destination = join(paths.rootDir, 'woo' + suffix)
    try {
      await lstat(destination)
      continue
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    try {
      await rename(join(paths.rootDir, 'chief' + suffix), destination)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }
  return paths
}
