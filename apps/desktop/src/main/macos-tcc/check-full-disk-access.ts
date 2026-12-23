import { opendirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultChromeUserDataDir } from '../browser/chrome-cookie-importer.js'

function probeDirectory(path: string) {
  const dir = opendirSync(path, { bufferSize: 1 })
  try {
    dir.readSync()
  } finally {
    dir.closeSync()
  }
}

export function canReadProtectedDirectories(paths: string[], probe = probeDirectory) {
  let confirmed = false
  for (const path of paths) {
    try {
      probe(path)
      confirmed = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') return false
    }
  }
  return confirmed
}

export function checkMacFullDiskAccess() {
  if (process.platform !== 'darwin') return true
  return canReadProtectedDirectories([
    join(homedir(), 'Library', 'Safari'),
    defaultChromeUserDataDir()
  ])
}
