import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultChromeUserDataDir } from '../browser/chrome-cookie-importer.js'

export function checkMacFullDiskAccess() {
  if (process.platform !== 'darwin') return true
  for (const dir of [defaultChromeUserDataDir(), join(homedir(), 'Library', 'Safari')]) {
    try {
      readdirSync(dir)
      return true
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (code === 'EPERM' || code === 'EACCES') return false
    }
  }
  return true
}
