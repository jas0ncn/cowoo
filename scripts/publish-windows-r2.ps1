param(
  [Parameter(Mandatory)][string]$Tag,
  [string]$Artifacts = 'apps/desktop/dist',
  [switch]$Unsigned,
  [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
if ($Tag -notmatch '^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$') {
  throw 'Pass a stable release tag in the form vX.Y.Z.'
}
$version = $Tag.Substring(1)
$releaseVersion = [version]$version
$installerName = "Cowoo-${version}-Windows-x64.exe"
$blockmapName = "$installerName.blockmap"
$manifest = (Resolve-Path -LiteralPath (Join-Path $Artifacts 'latest-Windows.yml')).Path
$installer = (Resolve-Path -LiteralPath (Join-Path $Artifacts $installerName)).Path
$blockmap = (Resolve-Path -LiteralPath (Join-Path $Artifacts $blockmapName)).Path

function Assert-SignedBinary([string]$Path, [string[]]$Signers) {
  $signature = Get-AuthenticodeSignature -LiteralPath $Path
  if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate) {
    throw "Authenticode verification failed for $([IO.Path]::GetFileName($Path))."
  }
  $fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($signature.SignerCertificate.RawData))
  if ($fingerprint -notin $signers) { throw 'The Windows signing certificate is not allowlisted.' }
}

if (-not $Unsigned) {
  $app = (Resolve-Path -LiteralPath (Join-Path $Artifacts 'win-unpacked/Cowoo.exe')).Path
  $updateConfig = Get-Content -LiteralPath (Join-Path $Artifacts 'win-unpacked/resources/app-update.yml') -Raw
  if ($updateConfig -notmatch '(?m)^url: https://download\.cowoo\.dev/windows\r?$' -or
      $updateConfig -notmatch '(?m)^publisherName:\r?\n[ \t]+-[ \t]+\S') {
    throw 'The packaged Windows update configuration does not identify the production feed and publisher.'
  }

  $signers = @($env:COWOO_WINDOWS_UPDATE_SIGNERS -split ',' | ForEach-Object { $_.Trim().ToUpperInvariant() })
  if (-not $signers.Count -or @($signers | Where-Object { $_ -notmatch '^[A-F0-9]{64}$' }).Count) {
    throw 'Set COWOO_WINDOWS_UPDATE_SIGNERS to the release certificate fingerprints.'
  }

  Assert-SignedBinary $app $signers
  Assert-SignedBinary $installer $signers
}

$installerBytes = Get-Item -LiteralPath $installer
$installerDigest = [Convert]::ToBase64String([Convert]::FromHexString(
  (Get-FileHash -LiteralPath $installer -Algorithm SHA512).Hash
))
$manifestText = Get-Content -LiteralPath $manifest -Raw
$expectedName = [regex]::Escape($installerName)
$expectedVersion = [regex]::Escape($version)
$expectedDigest = [regex]::Escape($installerDigest)
if ($manifestText -notmatch "(?m)^version: $expectedVersion\r?$" -or
    $manifestText -notmatch "(?m)^path: $expectedName\r?$" -or
    $manifestText -notmatch "(?m)^sha512: $expectedDigest\r?$" -or
    $manifestText -notmatch "(?m)^  - url: $expectedName\r?\n    sha512: $expectedDigest\r?\n    size: $($installerBytes.Length)\r?$") {
  throw 'The Windows update manifest does not match the installer.'
}
if ((Get-Item -LiteralPath $blockmap).Length -eq 0) { throw 'The Windows block map is empty.' }
Write-Host "Verified Windows release $Tag and its update manifest."
if ($VerifyOnly) { return }

if ($env:CLOUDFLARE_ACCOUNT_ID -notmatch '^[a-f0-9]{32}$') { throw 'Set CLOUDFLARE_ACCOUNT_ID.' }
if (-not $env:AWS_ACCESS_KEY_ID -or -not $env:AWS_SECRET_ACCESS_KEY) { throw 'Set the R2 credentials.' }
$bucket = if ($env:R2_BUCKET) { $env:R2_BUCKET } else { 'cowoo-downloads' }
$endpoint = "https://$env:CLOUDFLARE_ACCOUNT_ID.r2.cloudflarestorage.com"
$awsPath = (Get-Command aws -CommandType Application).Source
$env:AWS_PAGER = ''
$env:AWS_REQUEST_CHECKSUM_CALCULATION = 'when_required'
$env:AWS_RESPONSE_CHECKSUM_VALIDATION = 'when_required'
$PSNativeCommandUseErrorActionPreference = $false

function Invoke-R2([string[]]$Arguments) {
  $output = & $awsPath --endpoint-url $endpoint --region auto s3api @Arguments 2>&1
  return @{ Code = $LASTEXITCODE; Output = ($output | Out-String).Trim() }
}

function Get-R2Head([string]$Key) {
  $result = Invoke-R2 @('head-object', '--bucket', $bucket, '--key', $Key, '--output', 'json')
  if ($result.Code -eq 0) { return $result.Output | ConvertFrom-Json }
  if ($result.Output -match '\(404\).*HeadObject|\(NotFound\).*HeadObject') { return $null }
  throw "Could not inspect R2 object '$Key'. $($result.Output)"
}

function Put-R2Object([string]$Path, [string]$Key, [string]$Type, [bool]$Immutable) {
  $digest = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
  $cache = if ($Immutable) { 'public, max-age=31536000, immutable' } else { 'public, max-age=300, must-revalidate' }
  for ($attempt = 0; $attempt -lt 5; $attempt++) {
    $head = Get-R2Head $Key
    $condition = @('--if-none-match', '*')
    if ($head) {
      if ($Immutable) {
        if ($head.Metadata.sha256 -eq $digest) { return }
        throw "Immutable R2 object '$Key' differs. Publish a new version."
      }
      if ([string]$head.Metadata.version -notmatch '^\d+\.\d+\.\d+$' -or -not $head.ETag) {
        throw "Cannot determine the version of existing R2 object '$Key'."
      }
      $current = [version]$head.Metadata.version
      if ($current -gt $releaseVersion) {
        Write-Host "Kept '$Key' on the newer version $current."
        return
      }
      if ($current -eq $releaseVersion) {
        if ($head.Metadata.sha256 -eq $digest) { return }
        throw "Published R2 object '$Key' differs for $Tag. Publish a new version."
      }
      $condition = @('--if-match', [string]$head.ETag)
    }

    $result = Invoke-R2 (@(
      'put-object', '--bucket', $bucket, '--key', $Key, '--body', $Path,
      '--content-type', $Type, '--cache-control', $cache, '--metadata', "version=$version,sha256=$digest"
    ) + $condition)
    if ($result.Code -eq 0) { return }
    if ($result.Output -notmatch 'PreconditionFailed|ConditionalRequestConflict|\(412\)|\(409\)') {
      throw "Could not publish '$Key'. $($result.Output)"
    }
  }
  throw "Concurrent writes prevented publication of '$Key'. Retry the release."
}

Put-R2Object $installer "windows/$installerName" 'application/octet-stream' $true
Put-R2Object $blockmap "windows/$blockmapName" 'application/octet-stream' $true
if (-not $Unsigned) {
  Put-R2Object $manifest "windows/releases/$Tag/latest-Windows.yml" 'application/yaml' $true
}
foreach ($asset in @($installerName, $blockmapName)) {
  $response = Invoke-WebRequest -Uri "https://download.cowoo.dev/windows/$asset" -Method Head -TimeoutSec 30
  if ($response.StatusCode -ne 200) { throw "R2 CDN cannot serve '$asset'." }
}
Put-R2Object $installer 'latest/Cowoo-Windows-x64.exe' 'application/octet-stream' $false
Put-R2Object $installer 'latest/Cowoo-Windows-x64-Setup.exe' 'application/octet-stream' $false
if (-not $Unsigned) {
  Put-R2Object $manifest 'windows/latest-Windows.yml' 'application/yaml' $false
}
Write-Host "Finished Windows R2 publication for $Tag."
