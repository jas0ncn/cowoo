import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const KEYCHAIN_SERVICE = 'Cowoo Connector Master Key'
const KEYCHAIN_ACCOUNT = 'cowoo'
const KEYCHAIN_TIMEOUT_MS = 3_000
const CIPHER_PREFIX = 'v1:'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32
const SENSITIVE_KEY_PATTERN = /secret|token|cipher/i

export interface ConnectorSecretStoreOptions {
  readonly keyFilePath: string
  readonly disableKeychain?: boolean
}

export function formatSecretHint(secret: string): string {
  const trimmed = secret.trim()
  if (trimmed.length < 8) return '••••'
  return `••••${trimmed.slice(-4)}`
}

export function redactConnectorSecrets(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value
  if (typeof value !== 'object') return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)

  if (Array.isArray(value)) {
    return value.map((item) => redactConnectorSecrets(item, seen))
  }

  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = '[REDACTED]'
    } else {
      output[key] = redactConnectorSecrets(entry, seen)
    }
  }
  return output
}

async function readMacKeychainMasterKey(): Promise<Buffer | null> {
  if (process.platform !== 'darwin') return null
  try {
    const { stdout } = await execFileAsync(
      'security',
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
      { timeout: KEYCHAIN_TIMEOUT_MS }
    )
    const raw = Buffer.from(stdout.trim(), 'base64')
    return raw.length === KEY_BYTES ? raw : null
  } catch {
    return null
  }
}

async function writeMacKeychainMasterKey(key: Buffer): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  try {
    await execFileAsync(
      'security',
      [
        'add-generic-password',
        '-U',
        '-s',
        KEYCHAIN_SERVICE,
        '-a',
        KEYCHAIN_ACCOUNT,
        '-w',
        key.toString('base64')
      ],
      { timeout: KEYCHAIN_TIMEOUT_MS }
    )
    return true
  } catch {
    return false
  }
}

async function readKeyFile(keyFilePath: string): Promise<Buffer | null> {
  try {
    const content = (await readFile(keyFilePath, 'utf8')).trim()
    const raw = Buffer.from(content, 'base64')
    return raw.length === KEY_BYTES ? raw : null
  } catch {
    return null
  }
}

async function writeKeyFileAtomic(keyFilePath: string, key: Buffer): Promise<void> {
  await mkdir(dirname(keyFilePath), { recursive: true })
  const tempPath = `${keyFilePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(tempPath, `${key.toString('base64')}\n`, { mode: 0o600 })
  await chmod(tempPath, 0o600)
  await rename(tempPath, keyFilePath)
}

export class ConnectorSecretStore {
  private cachedKey: Buffer | null = null
  private keyLoadPromise: Promise<Buffer> | null = null
  private readonly keyFilePath: string
  private readonly disableKeychain: boolean

  constructor(options: ConnectorSecretStoreOptions) {
    this.keyFilePath = options.keyFilePath
    this.disableKeychain = options.disableKeychain ?? false
  }

  static forCowooHome(rootDir: string, disableKeychain = false): ConnectorSecretStore {
    return new ConnectorSecretStore({
      keyFilePath: join(rootDir, 'connector.key'),
      disableKeychain
    })
  }

  private async ensureMasterKey(): Promise<Buffer> {
    if (this.cachedKey) return this.cachedKey
    if (!this.keyLoadPromise) {
      this.keyLoadPromise = this.loadOrProvisionMasterKey()
        .then((key) => {
          this.cachedKey = key
          return key
        })
        .finally(() => {
          this.keyLoadPromise = null
        })
    }
    return this.keyLoadPromise
  }

  private async loadOrProvisionMasterKey(): Promise<Buffer> {
    if (!this.disableKeychain) {
      const fromKeychain = await readMacKeychainMasterKey()
      if (fromKeychain) return fromKeychain
    }

    const fromFile = await readKeyFile(this.keyFilePath)
    if (fromFile) return fromFile

    const generated = randomBytes(KEY_BYTES)
    if (!this.disableKeychain) {
      const savedInKeychain = await writeMacKeychainMasterKey(generated)
      if (savedInKeychain) return generated
    }

    await writeKeyFileAtomic(this.keyFilePath, generated)
    return generated
  }

  async encrypt(plaintext: string): Promise<string> {
    const key = await this.ensureMasterKey()
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const authTag = cipher.getAuthTag()
    return `${CIPHER_PREFIX}${Buffer.concat([iv, authTag, encrypted]).toString('base64')}`
  }

  async decrypt(ciphertext: string): Promise<string> {
    if (!ciphertext.startsWith(CIPHER_PREFIX)) {
      throw new Error('Unsupported connector secret format')
    }
    const key = await this.ensureMasterKey()
    const payload = Buffer.from(ciphertext.slice(CIPHER_PREFIX.length), 'base64')
    if (payload.length < IV_BYTES + TAG_BYTES + 1) {
      throw new Error('Corrupted connector secret payload')
    }
    const iv = payload.subarray(0, IV_BYTES)
    const authTag = payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
    const data = payload.subarray(IV_BYTES + TAG_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(authTag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  }
}
