import { execFile } from 'node:child_process'
import { createDecipheriv, pbkdf2Sync } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const CURSOR_SAFE_STORAGE_PREFIX = 'cursor-safe-storage:v1:'

const KEYCHAIN_METADATA_TIMEOUT_MS = 2_000
const KEYCHAIN_READ_TIMEOUT_MS = 8_000
const MAC_SAFE_STORAGE_SERVICE = 'Cursor Safe Storage'
const MAC_SAFE_STORAGE_ACCOUNT = 'Cursor Key'
const CHROMIUM_SALT = 'saltysalt'
const CHROMIUM_CBC_IV = Buffer.alloc(16, 0x20)

export interface SafeStorageDecryptDeps {
  readonly readMacKeychainSecret?: (service: string, account?: string) => Promise<string | null>
  readonly hasMacKeychainItem?: (service: string) => Promise<boolean>
  readonly readLinuxKeyringSecret?: () => Promise<string | null>
  readonly readWindowsMasterKey?: (cursorAppDir: string) => Promise<Buffer | null>
}

export function decryptChromiumCbcSafeStorageBuffer(
  buffer: Buffer,
  password: string,
  iterations: number
): string | null {
  if (buffer.length <= 3) return null
  const version = buffer.subarray(0, 3).toString('ascii')
  if (version !== 'v10' && version !== 'v11') return null
  const ciphertext = buffer.subarray(3)
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return null
  try {
    const key = pbkdf2Sync(password, CHROMIUM_SALT, iterations, 16, 'sha1')
    const decipher = createDecipheriv('aes-128-cbc', key, CHROMIUM_CBC_IV)
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
      .toString('utf8')
      .trim()
    return decrypted || null
  } catch {
    return null
  }
}

export function decryptWindowsSafeStorageBuffer(buffer: Buffer, masterKey: Buffer): string | null {
  if (buffer.length <= 3 + 12 + 16) return null
  const version = buffer.subarray(0, 3).toString('ascii')
  if (version !== 'v10') return null
  try {
    const iv = buffer.subarray(3, 15)
    const tag = buffer.subarray(buffer.length - 16)
    const ciphertext = buffer.subarray(15, buffer.length - 16)
    const decipher = createDecipheriv('aes-256-gcm', masterKey, iv)
    decipher.setAuthTag(tag)
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
      .toString('utf8')
      .trim()
    return decrypted || null
  } catch {
    return null
  }
}

export async function hasMacKeychainItem(service: string): Promise<boolean> {
  try {
    // Checking metadata without `-w` never triggers a macOS Keychain authorization prompt.
    await execFileAsync('security', ['find-generic-password', '-s', service], {
      timeout: KEYCHAIN_METADATA_TIMEOUT_MS
    })
    return true
  } catch {
    return false
  }
}

export async function readMacKeychainSecret(
  service: string,
  account?: string
): Promise<string | null> {
  // Check exact account metadata first (never prompts) so a cancel/timeout never triggers two dialogs.
  let args = ['find-generic-password', '-s', service, '-w']
  if (account) {
    try {
      await execFileAsync('security', ['find-generic-password', '-s', service, '-a', account], {
        timeout: KEYCHAIN_METADATA_TIMEOUT_MS
      })
      args = ['find-generic-password', '-s', service, '-a', account, '-w']
    } catch {
      // Account didn't match; fall back to service-only lookup.
    }
  }
  try {
    const { stdout } = await execFileAsync('security', args, {
      timeout: KEYCHAIN_READ_TIMEOUT_MS
    })
    const trimmed = stdout.trim()
    return trimmed || null
  } catch {
    return null
  }
}

async function readLinuxKeyringSecret(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('secret-tool', ['lookup', 'application', 'Cursor'], {
      timeout: 3_000
    })
    return stdout.trim() || null
  } catch {
    return null
  }
}

async function readWindowsMasterKey(cursorAppDir: string): Promise<Buffer | null> {
  try {
    const localStateRaw = await readFile(join(cursorAppDir, 'Local State'), 'utf8')
    const parsed = JSON.parse(localStateRaw) as { os_crypt?: { encrypted_key?: unknown } }
    const encryptedKeyB64 = parsed?.os_crypt?.encrypted_key
    if (typeof encryptedKeyB64 !== 'string' || !encryptedKeyB64) return null
    const rawKey = Buffer.from(encryptedKeyB64, 'base64')
    if (rawKey.subarray(0, 5).toString('ascii') !== 'DPAPI') return null
    const dpapiPayloadB64 = rawKey.subarray(5).toString('base64')
    const script = [
      'Add-Type -AssemblyName System.Security;',
      `$bytes = [Convert]::FromBase64String('${dpapiPayloadB64}');`,
      '$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);',
      '[Convert]::ToBase64String($plain)'
    ].join(' ')
    const { stdout } = await execFileAsync(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 5_000 }
    )
    const trimmed = stdout.trim()
    return trimmed ? Buffer.from(trimmed, 'base64') : null
  } catch {
    return null
  }
}

export async function decryptCursorSafeStorageToken(
  rawToken: string,
  platform: NodeJS.Platform,
  cursorAppDir: string,
  deps: SafeStorageDecryptDeps = {}
): Promise<{ token: string | null; keychainLocked: boolean }> {
  if (!rawToken.startsWith(CURSOR_SAFE_STORAGE_PREFIX)) {
    return { token: rawToken, keychainLocked: false }
  }

  const encoded = rawToken.slice(CURSOR_SAFE_STORAGE_PREFIX.length)
  if (!encoded) return { token: null, keychainLocked: false }
  const buffer = Buffer.from(encoded, 'base64')
  const version = buffer.subarray(0, 3).toString('ascii')

  if (platform === 'darwin') {
    const checkItem = deps.hasMacKeychainItem ?? hasMacKeychainItem
    if (!(await checkItem(MAC_SAFE_STORAGE_SERVICE))) {
      return { token: null, keychainLocked: false }
    }
    const readSecret = deps.readMacKeychainSecret ?? readMacKeychainSecret
    const password = await readSecret(MAC_SAFE_STORAGE_SERVICE, MAC_SAFE_STORAGE_ACCOUNT)
    if (!password) return { token: null, keychainLocked: true }
    return {
      token: decryptChromiumCbcSafeStorageBuffer(buffer, password, 1003),
      keychainLocked: false
    }
  }

  if (platform === 'linux') {
    if (version === 'v10') {
      return {
        token: decryptChromiumCbcSafeStorageBuffer(buffer, 'peanuts', 1),
        keychainLocked: false
      }
    }
    if (version === 'v11') {
      const readSecret = deps.readLinuxKeyringSecret ?? readLinuxKeyringSecret
      const password = await readSecret()
      if (!password) return { token: null, keychainLocked: true }
      return {
        token: decryptChromiumCbcSafeStorageBuffer(buffer, password, 1),
        keychainLocked: false
      }
    }
    return { token: null, keychainLocked: false }
  }

  if (platform === 'win32') {
    const readMasterKey = deps.readWindowsMasterKey ?? readWindowsMasterKey
    const masterKey = await readMasterKey(cursorAppDir)
    if (!masterKey) return { token: null, keychainLocked: true }
    return {
      token: decryptWindowsSafeStorageBuffer(buffer, masterKey),
      keychainLocked: false
    }
  }

  return { token: null, keychainLocked: false }
}
