import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  decryptCursorSafeStorageToken,
  hasMacKeychainItem,
  readMacKeychainSecret,
  type SafeStorageDecryptDeps
} from './cursor-safe-storage.js'

export const CURSOR_DEFAULT_BACKEND_URL = 'https://api2.cursor.sh'

const CLI_KEYCHAIN_SERVICE = 'cursor-access-token'
const CLI_KEYCHAIN_ACCOUNT = 'cursor-user'

export interface CursorCredentials {
  readonly token: string | null
  readonly accountLabel: string | null
  readonly planLabel: string | null
  readonly backendUrl: string
  readonly keychainLocked?: boolean
}

export interface CursorStateMetadata {
  readonly rawAccessToken: string | null
  readonly accountLabel: string | null
  readonly planLabel: string | null
  readonly backendUrl: string
}

export interface ReadCursorCredentialsOptions extends SafeStorageDecryptDeps {
  readonly env?: Record<string, string>
  readonly platform?: NodeJS.Platform
  readonly homeDir?: string
  readonly cursorAppDir?: string
  readonly stateDbPath?: string
}

export function formatCursorPlanLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_')
  switch (normalized) {
    case 'pro':
      return 'Pro'
    case 'pro_plus':
    case 'pro+':
    case 'proplus':
      return 'Pro+'
    case 'ultra':
      return 'Ultra'
    case 'free':
    case 'hobby':
      return 'Free'
    case 'business':
      return 'Business'
    case 'team':
      return 'Team'
    case 'enterprise':
      return 'Enterprise'
    default:
      return trimmed
        .replace(/[_-]+/g, ' ')
        .split(/\s+/)
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ''))
        .join(' ')
  }
}

export function resolveCursorBackendUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return CURSOR_DEFAULT_BACKEND_URL
  try {
    const parsed = new URL(raw.trim())
    if (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      (parsed.hostname === 'api2.cursor.sh' || parsed.hostname.endsWith('.cursor.sh'))
    ) {
      return parsed.origin
    }
  } catch {
    // Fall back to default Cursor backend.
  }
  return CURSOR_DEFAULT_BACKEND_URL
}

export function defaultCursorAppDir(
  platform: NodeJS.Platform = process.platform,
  homeDir = homedir(),
  env: Record<string, string | undefined> = process.env
): string {
  if (platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support', 'Cursor')
  }
  if (platform === 'win32') {
    return join(env['APPDATA'] ?? join(homeDir, 'AppData', 'Roaming'), 'Cursor')
  }
  return join(homeDir, '.config', 'Cursor')
}

export function readCursorStateDbMetadata(stateDbPath: string): CursorStateMetadata | null {
  if (!existsSync(stateDbPath)) return null
  let db: DatabaseSync | null = null
  try {
    db = new DatabaseSync(stateDbPath, { readOnly: true })
    db.exec('PRAGMA query_only = ON;')
    db.exec('PRAGMA busy_timeout = 800;')
    const rows = db
      .prepare(
        `SELECT key, value FROM ItemTable WHERE key IN (
          'cursorAuth/accessToken',
          'cursorAuth/cachedEmail',
          'cursorAuth/stripeMembershipType',
          'cursorAuth/storedServerBackendUrl'
        )`
      )
      .all() as Array<{ key?: unknown; value?: unknown }>

    const values = new Map<string, string>()
    for (const row of rows) {
      if (typeof row.key === 'string' && typeof row.value === 'string') {
        values.set(row.key, row.value)
      }
    }

    return {
      rawAccessToken: values.get('cursorAuth/accessToken')?.trim() || null,
      accountLabel: values.get('cursorAuth/cachedEmail')?.trim() || null,
      planLabel: formatCursorPlanLabel(values.get('cursorAuth/stripeMembershipType')),
      backendUrl: resolveCursorBackendUrl(values.get('cursorAuth/storedServerBackendUrl'))
    }
  } catch {
    return null
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore close errors on transient external locks.
    }
  }
}

async function readCliAuthFiles(
  homeDir: string
): Promise<{ token: string | null; accountLabel: string | null; planLabel: string | null } | null> {
  const candidates = [
    join(homeDir, '.cursor', 'auth.json'),
    join(homeDir, '.config', 'cursor', 'auth.json')
  ]
  for (const filePath of candidates) {
    try {
      const raw = await readFile(filePath, 'utf8')
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const token =
        typeof parsed['accessToken'] === 'string' && parsed['accessToken'].trim()
          ? parsed['accessToken'].trim()
          : typeof parsed['token'] === 'string' && parsed['token'].trim()
            ? parsed['token'].trim()
            : null
      if (!token) continue
      const email =
        typeof parsed['email'] === 'string' && parsed['email'].trim()
          ? parsed['email'].trim()
          : null
      return {
        token,
        accountLabel: email,
        planLabel: formatCursorPlanLabel(parsed['membershipType'] ?? parsed['plan'])
      }
    } catch {
      continue
    }
  }
  return null
}

function extractEmailFromJwt(token: string): string | null {
  const parts = token.split('.')
  if (parts.length < 2) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >
    return typeof payload['email'] === 'string' && payload['email'].trim()
      ? payload['email'].trim()
      : null
  } catch {
    return null
  }
}

export async function readCursorCredentials(
  options: ReadCursorCredentialsOptions = {}
): Promise<CursorCredentials | null> {
  const platform = options.platform ?? process.platform
  const homeDir = options.homeDir ?? homedir()
  const cursorAppDir = options.cursorAppDir ?? defaultCursorAppDir(platform, homeDir, process.env)
  const stateDbPath =
    options.stateDbPath ?? join(cursorAppDir, 'User', 'globalStorage', 'state.vscdb')
  const stateMeta = readCursorStateDbMetadata(stateDbPath)
  const backendUrl = stateMeta?.backendUrl ?? CURSOR_DEFAULT_BACKEND_URL

  const envToken =
    options.env?.['CURSOR_AUTH_TOKEN']?.trim() ||
    options.env?.['CURSOR_ACCESS_TOKEN']?.trim() ||
    process.env['CURSOR_AUTH_TOKEN']?.trim() ||
    process.env['CURSOR_ACCESS_TOKEN']?.trim() ||
    null
  if (envToken) {
    return {
      token: envToken,
      accountLabel: stateMeta?.accountLabel ?? extractEmailFromJwt(envToken),
      planLabel: stateMeta?.planLabel ?? null,
      backendUrl
    }
  }

  const cliFile = await readCliAuthFiles(homeDir)
  if (cliFile?.token) {
    return {
      token: cliFile.token,
      accountLabel:
        cliFile.accountLabel ?? stateMeta?.accountLabel ?? extractEmailFromJwt(cliFile.token),
      planLabel: cliFile.planLabel ?? stateMeta?.planLabel ?? null,
      backendUrl
    }
  }

  let keychainLocked = false
  if (platform === 'darwin') {
    const checkItem = options.hasMacKeychainItem ?? hasMacKeychainItem
    if (await checkItem(CLI_KEYCHAIN_SERVICE)) {
      const readSecret = options.readMacKeychainSecret ?? readMacKeychainSecret
      const cliToken = await readSecret(CLI_KEYCHAIN_SERVICE, CLI_KEYCHAIN_ACCOUNT)
      if (cliToken) {
        return {
          token: cliToken,
          accountLabel: stateMeta?.accountLabel ?? extractEmailFromJwt(cliToken),
          planLabel: stateMeta?.planLabel ?? null,
          backendUrl
        }
      }
      keychainLocked = true
    }
  }

  if (stateMeta?.rawAccessToken) {
    const decrypted = await decryptCursorSafeStorageToken(
      stateMeta.rawAccessToken,
      platform,
      cursorAppDir,
      options
    )
    if (decrypted.token) {
      return {
        token: decrypted.token,
        accountLabel: stateMeta.accountLabel ?? extractEmailFromJwt(decrypted.token),
        planLabel: stateMeta.planLabel,
        backendUrl
      }
    }
    if (decrypted.keychainLocked) {
      keychainLocked = true
    }
  }

  if (keychainLocked) {
    return {
      token: null,
      accountLabel: stateMeta?.accountLabel ?? null,
      planLabel: stateMeta?.planLabel ?? null,
      backendUrl,
      keychainLocked: true
    }
  }

  return null
}
