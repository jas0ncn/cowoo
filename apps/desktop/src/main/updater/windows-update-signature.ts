import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import electronUpdater, { type AppUpdater } from 'electron-updater'
import { translateMain } from '../i18n/main-i18n.js'

declare const COWOO_WINDOWS_UPDATE_SIGNERS: string

const execFileAsync = promisify(execFile)
const inspectSignature = `
$ErrorActionPreference = 'Stop'
$signature = Get-AuthenticodeSignature -LiteralPath $env:COWOO_SIGNATURE_PATH
if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate) { exit 1 }
$sha256 = [Security.Cryptography.SHA256]::Create()
$fingerprint = [BitConverter]::ToString($sha256.ComputeHash($signature.SignerCertificate.RawData))
$fingerprint.Replace('-', '')
`

export type WindowsUpdateVerifier = (file: string) => Promise<string | null>

export function configureWindowsUpdater(updater: AppUpdater): false | null | WindowsUpdateVerifier {
  if (process.platform !== 'win32') return null
  const configured =
    typeof COWOO_WINDOWS_UPDATE_SIGNERS === 'string' ? COWOO_WINDOWS_UPDATE_SIGNERS : ''
  const signers = configured
    .toUpperCase()
    .split(',')
    .map((value) => value.trim())
  if (!signers.every((value) => /^[A-F0-9]{64}$/.test(value))) return false
  if (!(updater instanceof electronUpdater.NsisUpdater)) return false
  try {
    const config = readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8')
    if (!/^publisherName:\r?\n[ \t]+-[ \t]+\S/m.test(config)) return false
  } catch {
    return false
  }

  const verify: WindowsUpdateVerifier = async (file) => {
    try {
      const powershell = join(
        process.env['SystemRoot'] ?? 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe'
      )
      const { stdout } = await execFileAsync(
        powershell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(inspectSignature, 'utf16le').toString('base64')
        ],
        { env: { ...process.env, COWOO_SIGNATURE_PATH: file }, timeout: 30_000, windowsHide: true }
      )
      if (signers.includes(stdout.trim().toUpperCase())) return null
    } catch {
      return translateMain(
        'updates.windowsSignatureUnverified',
        'The Windows installer signature could not be verified.'
      )
    }
    return translateMain(
      'updates.windowsSignerUnrecognized',
      'The Windows installer signer is not recognized.'
    )
  }
  updater.verifyUpdateCodeSignature = (_publisherNames, file) => verify(file)
  return verify
}
