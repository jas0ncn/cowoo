import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { ensureWindowsPrivateData, WindowsPrivateDataError } from './windows-private-data.js'

it.skipIf(process.platform !== 'win32')(
  'validates Windows data ACLs before opening daemon storage',
  () => {
    const temporaryRoot = tmpdir()
    const fixture = mkdtempSync(join(temporaryRoot, 'cowoo-windows-acl-'))
    if (dirname(fixture) !== temporaryRoot) throw new Error('Unexpected temporary directory.')
    try {
      const storage = join(fixture, 'storage')
      const runtimeFile = join(storage, 'daemon-test.json')
      ensureWindowsPrivateData([storage], [runtimeFile])
      writeFileSync(runtimeFile, '{}')
      expect(() => ensureWindowsPrivateData([storage], [runtimeFile])).not.toThrow()

      const link = join(fixture, 'alias')
      symlinkSync(storage, link, 'junction')
      expect(() => ensureWindowsPrivateData([link])).toThrow(WindowsPrivateDataError)

      const icacls = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'icacls.exe')
      execFileSync(icacls, [runtimeFile, '/grant', '*S-1-1-0:(R)'], { windowsHide: true })
      expect(() => ensureWindowsPrivateData([storage], [runtimeFile])).toThrow(
        WindowsPrivateDataError
      )
    } finally {
      rmSync(fixture, { force: true, recursive: true })
    }
  }
)
