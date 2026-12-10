import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { WindowsPrivateDataError } from '@cowoo/shared/windows-private-data'

const readDataDirectory = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Cowoo')
if ($null -ne $key) {
  try { [Console]::Write([string]$key.GetValue('DataDirectory', '')) }
  finally { $key.Dispose() }
}
`

export function readWindowsDataDirectory(localAppData: string): string {
  let configured: string
  try {
    const powershell = join(
      process.env['SystemRoot'] ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    configured = execFileSync(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(readDataDirectory, 'utf16le').toString('base64')
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, windowsHide: true }
    )
  } catch {
    throw new WindowsPrivateDataError()
  }
  if (!configured) {
    const legacy = join(localAppData, 'Cowoo')
    if (existsSync(join(legacy, 'daemon')) || existsSync(join(legacy, 'desktop'))) return legacy
    return join(localAppData, '.cowoo')
  }
  const path = win32.normalize(configured)
  if (
    !/^[a-z]:\\./iu.test(path) ||
    /[<>:"/|?*]/u.test(path.slice(2)) ||
    Array.from(path).some((character) => character < ' ')
  ) {
    throw new WindowsPrivateDataError()
  }
  return path
}
