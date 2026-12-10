import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const script = String.raw`
$ErrorActionPreference = 'Stop'
$sidType = [Security.Principal.SecurityIdentifier]
$rights = [Security.AccessControl.FileSystemRights]::FullControl
$allow = [Security.AccessControl.AccessControlType]::Allow
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
$none = [Security.AccessControl.PropagationFlags]::None
$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$owners = @($currentUser, 'S-1-5-18', 'S-1-5-32-544')
$targets = ConvertFrom-Json $env:COWOO_WINDOWS_DATA_TARGETS

function Assert-Private($acl, $isDirectory) {
  if ($acl.GetOwner($sidType).Value -notin $owners) { throw 'Unexpected storage owner.' }
  $userRights = 0
  $inheritedRights = 0
  foreach ($ace in $acl.GetAccessRules($true, $true, $sidType)) {
    if ($ace.AccessControlType -ne $allow -or $ace.IdentityReference.Value -notin $owners) {
      throw 'Unexpected storage ACL.'
    }
    if ($ace.IdentityReference.Value -ne $currentUser) { continue }
    if (($ace.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -eq 0) {
      $userRights = $userRights -bor $ace.FileSystemRights
    }
    if (($ace.InheritanceFlags -band $inherit) -eq $inherit -and $ace.PropagationFlags -eq $none) {
      $inheritedRights = $inheritedRights -bor $ace.FileSystemRights
    }
  }
  if (($userRights -band $rights) -ne $rights) { throw 'Storage is not writable by its user.' }
  if ($isDirectory -and ($inheritedRights -band $rights) -ne $rights) {
    throw 'Storage does not protect new files and directories.'
  }
}

foreach ($path in $targets.directories) {
  $ancestor = [IO.DirectoryInfo]::new($path)
  while ($null -ne $ancestor) {
    if ($ancestor.Exists -and ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw 'Storage is redirected.'
    }
    $ancestor = $ancestor.Parent
  }
  $security = [Security.AccessControl.DirectorySecurity]::new()
  $security.SetAccessRuleProtection($true, $false)
  foreach ($owner in $owners) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
      $sidType::new($owner), $rights, $inherit, $none, $allow
    )
    $security.AddAccessRule($rule)
  }
  $directory = [IO.Directory]::CreateDirectory($path, $security)
  if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Storage is redirected.' }
  Assert-Private ($directory.GetAccessControl()) $true
}

foreach ($path in $targets.files) {
  try { $attributes = [IO.File]::GetAttributes($path) }
  catch [IO.FileNotFoundException] { continue }
  catch [IO.DirectoryNotFoundException] { continue }
  if ($attributes -band [IO.FileAttributes]'Directory,ReparsePoint') { throw 'Storage file is redirected.' }
  Assert-Private ([IO.File]::GetAccessControl($path)) $false
}
exit 0
`

export const WINDOWS_PRIVATE_DATA_EXIT_CODE = 78

export class WindowsPrivateDataError extends Error {
  readonly code = 'WINDOWS_PRIVATE_DATA'

  constructor() {
    super(
      'Cowoo needs a private, writable Windows data directory. Check LOCALAPPDATA and COWOO_HOME.'
    )
  }
}

export function ensureWindowsPrivateData(
  directories: readonly string[],
  files: readonly string[] = []
): void {
  if (process.platform !== 'win32') return
  try {
    const powershell = join(
      process.env['SystemRoot'] ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    execFileSync(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64')
      ],
      {
        env: {
          ...process.env,
          COWOO_WINDOWS_DATA_TARGETS: JSON.stringify({
            directories: [...new Set(directories.map((directory) => resolve(directory)))],
            files: files.map((file) => resolve(file))
          })
        },
        stdio: 'ignore',
        timeout: 10_000,
        windowsHide: true
      }
    )
  } catch {
    throw new WindowsPrivateDataError()
  }
}
