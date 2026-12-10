$ErrorActionPreference = 'Stop'

function Resolve-DataDirectory([string]$Value) {
  if ($Value -notmatch '^[A-Za-z]:\\' -or $Value.Substring(2) -match '[<>:"/|?*\x00-\x1f]') {
    throw 'Choose a folder on a local drive.'
  }
  $directory = [IO.DirectoryInfo]::new([IO.Path]::GetFullPath($Value).TrimEnd('\'))
  if ($null -eq $directory.Parent -or $Value.TrimEnd('\').Length -le 2) {
    throw 'Choose a folder rather than a drive root.'
  }
  if ($directory.FullName.TrimEnd('\') -ine $Value.TrimEnd('\')) {
    throw 'Choose a fully qualified folder path.'
  }
  if ($directory.Name -ine '.cowoo') { throw 'Choose a .cowoo data folder.' }
  $drive = [IO.DriveInfo]::new($directory.Root.FullName)
  if (-not $drive.IsReady -or $drive.DriveType -ne [IO.DriveType]::Fixed) {
    throw 'Choose a writable fixed drive.'
  }
  $directory
}

function Test-ContainsPath([string]$Parent, [string]$Child) {
  $Child -ieq $Parent -or $Child.StartsWith($Parent + '\', [StringComparison]::OrdinalIgnoreCase)
}

$root = Resolve-DataDirectory $env:COWOO_SETUP_DATA_DIRECTORY
$install = [IO.Path]::GetFullPath($env:COWOO_SETUP_PROGRAM_DIRECTORY).TrimEnd('\')
if ((Test-ContainsPath $root.FullName $install) -or (Test-ContainsPath $install $root.FullName)) {
  throw 'The data folder must be separate from the application folder.'
}

for ($ancestor = $root; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
  if ($ancestor.Exists -and ($ancestor.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'The folder is redirected.'
  }
}

$sidType = [Security.Principal.SecurityIdentifier]
$currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$owners = @($currentUser, 'S-1-5-18', 'S-1-5-32-544')
$fullControl = [Security.AccessControl.FileSystemRights]::FullControl
$inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
$none = [Security.AccessControl.PropagationFlags]::None
$allow = [Security.AccessControl.AccessControlType]::Allow
$security = [Security.AccessControl.DirectorySecurity]::new()
$security.SetAccessRuleProtection($true, $false)
foreach ($owner in $owners) {
  $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    $sidType::new($owner), $fullControl, $inherit, $none, $allow
  ))
}

function Assert-PrivateDirectory([IO.DirectoryInfo]$Directory) {
  if ($Directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'The folder is redirected.'
  }
  $acl = $Directory.GetAccessControl()
  if ($acl.GetOwner($sidType).Value -notin $owners) { throw 'The folder belongs to another user.' }
  $userRights = 0
  $inheritedRights = 0
  foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
    if ($rule.IdentityReference.Value -notin $owners -or $rule.AccessControlType -ne $allow) {
      throw 'The folder is shared.'
    }
    if ($rule.IdentityReference.Value -ne $currentUser) { continue }
    if (($rule.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -eq 0) {
      $userRights = $userRights -bor $rule.FileSystemRights
    }
    if (($rule.InheritanceFlags -band $inherit) -eq $inherit -and $rule.PropagationFlags -eq $none) {
      $inheritedRights = $inheritedRights -bor $rule.FileSystemRights
    }
  }
  if (($userRights -band $fullControl) -ne $fullControl -or
      ($inheritedRights -band $fullControl) -ne $fullControl) {
    throw 'The user needs full control of the folder and new files.'
  }
}

$root = [IO.Directory]::CreateDirectory($root.FullName, $security)
Assert-PrivateDirectory $root

foreach ($name in @('desktop', 'daemon')) {
  $path = Join-Path $root.FullName $name
  $child = [IO.DirectoryInfo]::new($path)
  if ($child.Exists) {
    Assert-PrivateDirectory $child
    $marker = Join-Path $path '.cowoo-owned'
    $attributes = [IO.File]::GetAttributes($marker)
    if (($attributes -band [IO.FileAttributes]'Directory,ReparsePoint') -or
        [IO.File]::ReadAllText($marker) -cne "cowoo-$name-data-v1") {
      throw 'The folder already contains non-Cowoo data.'
    }
  } elseif ([IO.File]::Exists($path)) {
    throw 'A file occupies the Cowoo data folder.'
  }
}
exit 0
