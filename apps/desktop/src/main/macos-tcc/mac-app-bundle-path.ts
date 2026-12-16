import { basename, dirname, extname } from 'node:path'

export function resolveMacAppBundlePath(executable: string, isPackaged: boolean) {
  let parent = dirname(executable)
  while (parent !== dirname(parent)) {
    if (extname(parent).toLowerCase() === '.app') {
      return { bundlePath: parent, displayName: basename(parent), isDevHost: !isPackaged }
    }
    parent = dirname(parent)
  }
  return null
}
