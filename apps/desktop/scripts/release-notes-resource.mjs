import { copyFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

export function stageReleaseNotesResource({ desktopDir, resourcesDir, version }) {
  const target = join(resourcesDir, 'release-notes.json')
  rmSync(target, { force: true })
  if (
    typeof version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)
  ) {
    return null
  }
  const source = resolve(desktopDir, '../../release-notes', `v${version}.json`)
  if (!existsSync(source)) return null
  copyFileSync(source, target)
  return target
}
