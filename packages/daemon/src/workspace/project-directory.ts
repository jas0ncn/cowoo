import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export function isWithinRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = relative(canonicalRoot, canonicalTarget)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

// Stored subpaths were canonical at selection time. Reject later redirection.
export async function checkedProjectDirectory(root: string, subpath: string): Promise<string> {
  const canonicalRoot = await realpath(root)
  const expected = resolve(canonicalRoot, subpath)
  if (
    isAbsolute(subpath) ||
    expected === canonicalRoot ||
    !isWithinRoot(canonicalRoot, expected) ||
    relative(expected, await realpath(expected)) !== '' ||
    !(await stat(expected)).isDirectory()
  ) {
    throw new Error('Thread directory is no longer a valid project subdirectory.')
  }
  return resolve(root, subpath)
}
