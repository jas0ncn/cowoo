$ErrorActionPreference = 'Stop'

function Assert-PlainDirectory([IO.DirectoryInfo]$Directory) {
  while ($null -ne $Directory) {
    if (-not $Directory.Exists -or ($Directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw 'A Cowoo data directory is missing or redirected.'
    }
    $Directory = $Directory.Parent
  }
}

function Test-PrivateDirectory([IO.DirectoryInfo]$Directory, [string]$UserSid) {
  $sidType = [Security.Principal.SecurityIdentifier]
  $trusted = @($UserSid, 'S-1-5-18', 'S-1-5-32-544')
  $acl = $Directory.GetAccessControl()
  if ($acl.GetOwner($sidType).Value -notin $trusted) { return $false }
  foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
    if ($rule.IdentityReference.Value -notin $trusted) { return $false }
  }
  return $true
}

function Get-OwnedDataRemovalPlan([IO.DirectoryInfo]$Directory, [string]$Marker, [string]$UserSid) {
  Assert-PlainDirectory $Directory
  if (-not (Test-PrivateDirectory $Directory $UserSid)) {
    throw 'Cowoo data ownership could not be verified.'
  }
  $markerPath = Join-Path $Directory.FullName '.cowoo-owned'
  $attributes = [IO.File]::GetAttributes($markerPath)
  if (($attributes -band [IO.FileAttributes]'Directory, ReparsePoint') -or
      [IO.File]::ReadAllText($markerPath) -cne $Marker) {
    throw 'Cowoo data ownership marker is invalid.'
  }

  $pending = [Collections.Generic.Stack[IO.FileSystemInfo]]::new()
  $entries = [Collections.Generic.List[IO.FileSystemInfo]]::new()
  $retained = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $repositoryCount = 0
  $pending.Push($Directory)
  while ($pending.Count -gt 0) {
    $entry = $pending.Pop()
    if ($entry -is [IO.DirectoryInfo] -and -not ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      Assert-PlainDirectory $entry
      if (-not (Test-PrivateDirectory $entry $UserSid)) { throw 'Cowoo data contains a shared folder.' }
      $children = @($entry.EnumerateFileSystemInfos())
      $names = $children.Name
      if ($names -icontains '.git' -or
          ($names -icontains 'HEAD' -and $names -icontains 'objects' -and $names -icontains 'refs')) {
        $repositoryCount++
        for ($ancestor = $entry; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
          $null = $retained.Add($ancestor.FullName)
          if ($ancestor.FullName -ieq $Directory.FullName) { break }
        }
        continue
      }
      foreach ($child in $children) { $pending.Push($child) }
    }
    $entries.Add($entry)
  }
  if ($retained.Contains($Directory.FullName)) { $null = $retained.Add($markerPath) }
  return @{
    Entries = @($entries | Where-Object { -not $retained.Contains($_.FullName) })
    RepositoryCount = $repositoryCount
  }
}

function Remove-OwnedDataEntries([IO.FileSystemInfo[]]$Entries) {
  for ($i = $Entries.Count - 1; $i -ge 0; $i--) {
    $entry = $Entries[$i]
    $parent = if ($entry -is [IO.DirectoryInfo]) { $entry.Parent } else { $entry.Directory }
    Assert-PlainDirectory $parent
    if ($entry -is [IO.DirectoryInfo]) {
      # A nonrecursive removal unlinks a junction without entering its target.
      [IO.Directory]::Delete($entry.FullName, $false)
    } else {
      [IO.File]::Delete($entry.FullName)
    }
  }
}

try {
  $local = [Environment]::GetFolderPath([Environment+SpecialFolder]::LocalApplicationData)
  if ([string]::IsNullOrWhiteSpace($local)) { throw 'Could not resolve Local AppData.' }
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Cowoo')
  $configured = if ($null -ne $key) {
    try { [string]$key.GetValue('DataDirectory', '') }
    finally { $key.Dispose() }
  }
  if (-not $configured) {
    $legacy = Join-Path $local 'Cowoo'
    $configured = if ((Test-Path -LiteralPath (Join-Path $legacy 'daemon')) -or
        (Test-Path -LiteralPath (Join-Path $legacy 'desktop'))) {
      $legacy
    } else {
      Join-Path $local '.cowoo'
    }
  }
  if ($configured -notmatch '^[A-Za-z]:\\.' -or $configured.Substring(2) -match '[<>:"/|?*\x00-\x1f]') {
    throw 'The configured Cowoo data directory is invalid.'
  }
  $root = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($configured).TrimEnd('\'))
  if ($null -eq $root.Parent -or $root.FullName -ine $configured.TrimEnd('\')) {
    throw 'The configured Cowoo data directory is invalid.'
  }
  if (-not $root.Exists) { exit 0 }
  Assert-PlainDirectory $root
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  if (-not (Test-PrivateDirectory $root $sid)) { throw 'The Cowoo data root is shared.' }

  $defaultDaemon = Join-Path $root.FullName 'daemon'
  $desktop = Join-Path $root.FullName 'desktop'
  $customDaemon = $env:COWOO_HOME
  if ($customDaemon) {
    if (-not [IO.Path]::IsPathRooted($customDaemon)) { throw 'A custom daemon path is relative.' }
    $customDaemon = [IO.Path]::GetFullPath($customDaemon).TrimEnd('\')
    if ($customDaemon -ieq $defaultDaemon) { $customDaemon = $null }
    elseif ($customDaemon.Equals($root.FullName, [StringComparison]::OrdinalIgnoreCase) -or
        $customDaemon.StartsWith($root.FullName + '\', [StringComparison]::OrdinalIgnoreCase) -or
        $root.FullName.StartsWith($customDaemon + '\', [StringComparison]::OrdinalIgnoreCase)) {
      throw 'A custom daemon path overlaps the default Cowoo data.'
    }
  }

  $targets = @(@{ Path = $desktop; Marker = 'cowoo-desktop-data-v1' })
  if (-not $customDaemon) {
    $targets += @{ Path = $defaultDaemon; Marker = 'cowoo-daemon-data-v1' }
  }
  $plans = @(foreach ($target in $targets) {
    $directory = [IO.DirectoryInfo]::new($target.Path)
    if ($directory.Exists) { Get-OwnedDataRemovalPlan $directory $target.Marker $sid }
    elseif ([IO.File]::Exists($target.Path)) { throw 'Cowoo data path is occupied.' }
  })

  $repositoryCount = 0
  foreach ($plan in $plans) {
    Remove-OwnedDataEntries $plan.Entries
    $repositoryCount += $plan.RepositoryCount
  }
  if ($repositoryCount -gt 0) {
    [Console]::WriteLine("Preserved $repositoryCount Git repositories or worktrees.")
    exit 2
  }
  if (-not [IO.Directory]::Exists($defaultDaemon) -and -not [IO.Directory]::Exists($desktop)) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Cowoo', $true)
    if ($null -ne $key) {
      try { $key.DeleteValue('DataDirectory', $false) }
      finally { $key.Dispose() }
    }
  }
  exit 0
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}
