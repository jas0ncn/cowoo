import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CURSOR_DEFAULT_BACKEND_URL,
  formatCursorPlanLabel,
  readCursorCredentials,
  resolveCursorBackendUrl
} from './cursor-credentials.js'
import {
  CURSOR_SAFE_STORAGE_PREFIX,
  decryptChromiumCbcSafeStorageBuffer,
  decryptWindowsSafeStorageBuffer
} from './cursor-safe-storage.js'
import {
  clearCursorRejectedTokenCache,
  fetchCursorQuota,
  mapCursorUsageResponse,
  parseCursorTimestampMs
} from './cursor-quota-fetcher.js'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-cursor-quota-'))
  tempDirs.push(dir)
  return dir
}

function createStateDb(dir: string, entries: Record<string, string>): string {
  const dbPath = join(dir, 'state.vscdb')
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);')
  const stmt = db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)')
  for (const [k, v] of Object.entries(entries)) {
    stmt.run(k, v)
  }
  db.close()
  return dbPath
}

function encryptMacSafeStorage(plaintext: string, password: string): string {
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  const iv = Buffer.alloc(16, 0x20)
  const cipher = createCipheriv('aes-128-cbc', key, iv)
  const body = Buffer.concat([
    Buffer.from('v10', 'ascii'),
    cipher.update(plaintext, 'utf8'),
    cipher.final()
  ])
  return `${CURSOR_SAFE_STORAGE_PREFIX}${body.toString('base64')}`
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('cursor-credentials', () => {
  it('formats known and custom Cursor plan labels', () => {
    expect(formatCursorPlanLabel('pro')).toBe('Pro')
    expect(formatCursorPlanLabel('pro_plus')).toBe('Pro+')
    expect(formatCursorPlanLabel('ultra')).toBe('Ultra')
    expect(formatCursorPlanLabel('hobby')).toBe('Free')
    expect(formatCursorPlanLabel('enterprise')).toBe('Enterprise')
    expect(formatCursorPlanLabel('team_custom')).toBe('Team Custom')
    expect(formatCursorPlanLabel('  ')).toBeNull()
  })

  it('validates backend URLs strictly to Cursor HTTPS origins', () => {
    expect(resolveCursorBackendUrl('https://api2.cursor.sh/extra')).toBe('https://api2.cursor.sh')
    expect(resolveCursorBackendUrl('https://eu.api2.cursor.sh')).toBe('https://eu.api2.cursor.sh')
    expect(resolveCursorBackendUrl('http://api2.cursor.sh')).toBe(CURSOR_DEFAULT_BACKEND_URL)
    expect(resolveCursorBackendUrl('https://evil.example.com')).toBe(CURSOR_DEFAULT_BACKEND_URL)
    expect(resolveCursorBackendUrl('https://user:pass@api2.cursor.sh')).toBe(
      CURSOR_DEFAULT_BACKEND_URL
    )
  })

  it('decrypts macOS v10 safeStorage and Windows v10 AES-GCM buffers', () => {
    const secretJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJlbWFpbCI6ImRldkBleGFtcGxlLmNvbSJ9.sig'
    const encoded = encryptMacSafeStorage(secretJwt, 'cursor-keychain-secret')
    const rawBuf = Buffer.from(encoded.slice(CURSOR_SAFE_STORAGE_PREFIX.length), 'base64')
    expect(decryptChromiumCbcSafeStorageBuffer(rawBuf, 'cursor-keychain-secret', 1003)).toBe(
      secretJwt
    )
    expect(decryptChromiumCbcSafeStorageBuffer(rawBuf, 'wrong-secret', 1003)).toBeNull()

    const masterKey = randomBytes(32)
    const iv = randomBytes(12)
    const gcmCipher = createCipheriv('aes-256-gcm', masterKey, iv)
    const encrypted = Buffer.concat([gcmCipher.update(secretJwt, 'utf8'), gcmCipher.final()])
    const tag = gcmCipher.getAuthTag()
    const winBuf = Buffer.concat([Buffer.from('v10', 'ascii'), iv, encrypted, tag])
    expect(decryptWindowsSafeStorageBuffer(winBuf, masterKey)).toBe(secretJwt)
  })

  it('reads encrypted state.vscdb token on macOS and surfaces keychain lock cleanly', async () => {
    const dir = makeTempDir()
    const secretJwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.sig'
    const dbPath = createStateDb(dir, {
      'cursorAuth/accessToken': encryptMacSafeStorage(secretJwt, 'my-secret'),
      'cursorAuth/cachedEmail': 'dev@example.com',
      'cursorAuth/stripeMembershipType': 'pro_plus',
      'cursorAuth/storedServerBackendUrl': 'https://api2.cursor.sh'
    })

    const unlocked = await readCursorCredentials({
      platform: 'darwin',
      homeDir: dir,
      stateDbPath: dbPath,
      hasMacKeychainItem: async (service) => service === 'Cursor Safe Storage',
      readMacKeychainSecret: async () => 'my-secret'
    })
    expect(unlocked).toEqual({
      token: secretJwt,
      accountLabel: 'dev@example.com',
      planLabel: 'Pro+',
      backendUrl: 'https://api2.cursor.sh'
    })

    const locked = await readCursorCredentials({
      platform: 'darwin',
      homeDir: dir,
      stateDbPath: dbPath,
      hasMacKeychainItem: async (service) => service === 'Cursor Safe Storage',
      readMacKeychainSecret: async () => null
    })
    expect(locked).toEqual({
      token: null,
      accountLabel: 'dev@example.com',
      planLabel: 'Pro+',
      backendUrl: 'https://api2.cursor.sh',
      keychainLocked: true
    })
  })

  it('reads Cursor CLI auth.json before falling back to state.vscdb', async () => {
    const dir = makeTempDir()
    mkdirSync(join(dir, '.cursor'), { recursive: true })
    writeFileSync(
      join(dir, '.cursor', 'auth.json'),
      JSON.stringify({ accessToken: 'cli-tok', email: 'cli@example.com', membershipType: 'ultra' })
    )
    const dbPath = createStateDb(dir, {
      'cursorAuth/accessToken': 'ide-tok',
      'cursorAuth/cachedEmail': 'ide@example.com'
    })

    const creds = await readCursorCredentials({
      platform: 'linux',
      homeDir: dir,
      stateDbPath: dbPath
    })
    expect(creds).toMatchObject({
      token: 'cli-tok',
      accountLabel: 'cli@example.com',
      planLabel: 'Ultra'
    })
  })
})

describe('cursor-quota-fetcher', () => {
  beforeEach(() => {
    clearCursorRejectedTokenCache()
  })

  it('parses millisecond strings, seconds, and ISO timestamps', () => {
    expect(parseCursorTimestampMs('1789718953000')).toBe(1_789_718_953_000)
    expect(parseCursorTimestampMs(1_789_718_953)).toBe(1_789_718_953_000)
    expect(parseCursorTimestampMs('2026-12-31T00:00:00Z')).toBe(Date.parse('2026-12-31T00:00:00Z'))
    expect(parseCursorTimestampMs('')).toBeNull()
  })

  it('maps monthly planUsage, Auto/API pools, and On-Demand spend limit', () => {
    const start = Date.parse('2026-12-01T00:00:00Z')
    const end = Date.parse('2027-01-01T00:00:00Z')
    const snapshot = mapCursorUsageResponse(
      {
        billingCycleStart: String(start),
        billingCycleEnd: String(end),
        planUsage: {
          totalSpend: 1516,
          includedSpend: 1516,
          limit: 2000,
          autoPercentUsed: 18.4,
          apiPercentUsed: 62.7,
          totalPercentUsed: 41.6
        },
        spendLimitUsage: {
          individualLimit: 5000,
          individualUsed: 1000
        }
      },
      {
        planInfo: { planInfo: { planName: 'pro_plus' } },
        accountLabel: 'dev@example.com',
        now: 123_456
      }
    )

    expect(snapshot.status).toBe('ok')
    expect(snapshot.accountLabel).toBe('dev@example.com')
    expect(snapshot.planLabel).toBe('Pro+')
    expect(snapshot.session).toBeNull()
    expect(snapshot.weekly).toBeNull()
    expect(snapshot.buckets).toEqual([
      {
        id: 'monthly',
        label: 'Monthly',
        group: null,
        usedPercent: 42,
        windowMinutes: 31 * 24 * 60,
        resetsAt: end
      },
      {
        id: 'auto',
        label: 'Auto',
        group: 'Auto',
        usedPercent: 18,
        windowMinutes: 31 * 24 * 60,
        resetsAt: end
      },
      {
        id: 'api',
        label: 'API',
        group: 'API',
        usedPercent: 63,
        windowMinutes: 31 * 24 * 60,
        resetsAt: end
      },
      {
        id: 'on-demand',
        label: 'On-Demand',
        group: 'On-Demand',
        usedPercent: 20,
        windowMinutes: 31 * 24 * 60,
        resetsAt: end
      }
    ])
  })

  it('derives monthly percentage from includedSpend / limit when totalPercentUsed is absent', () => {
    const snapshot = mapCursorUsageResponse({
      planUsage: { includedSpend: 1500, limit: 2000 }
    })
    expect(snapshot.status).toBe('ok')
    expect(snapshot.buckets).toEqual([
      {
        id: 'monthly',
        label: 'Monthly',
        group: null,
        usedPercent: 75,
        windowMinutes: 30 * 24 * 60,
        resetsAt: null
      }
    ])
  })

  it('returns unavailable when credentials are missing and backs off when keychain is locked', async () => {
    const missing = await fetchCursorQuota({
      readCredentials: async () => null,
      now: () => 5_000
    })
    expect(missing.status).toBe('unavailable')
    expect(missing.errorCode).toBe('missing_credentials')

    const locked = await fetchCursorQuota({
      readCredentials: async () => ({
        token: null,
        accountLabel: 'dev@example.com',
        planLabel: 'Pro',
        backendUrl: CURSOR_DEFAULT_BACKEND_URL,
        keychainLocked: true
      }),
      now: () => 5_000
    })
    expect(locked.status).toBe('error')
    expect(locked.errorCode).toBe('missing_credentials')
    expect(locked.retryAt).toBe(Number.MAX_SAFE_INTEGER)
  })

  it('keeps credentials on approved HTTPS origins and redacts transport errors', async () => {
    const calls: string[] = []
    const policies: (RequestRedirect | undefined)[] = []
    const result = await fetchCursorQuota({
      readCredentials: async () => ({
        token: 'fixture-private-value',
        accountLabel: null,
        planLabel: null,
        backendUrl: 'https://example.org'
      }),
      fetchImpl: async (url, init) => {
        calls.push(String(url))
        policies.push(init?.redirect)
        throw new Error('fixture-private-value')
      }
    })
    expect(calls).toHaveLength(2)
    expect(policies).toEqual(['error', 'error'])
    expect(calls.every((url) => new URL(url).origin === CURSOR_DEFAULT_BACKEND_URL)).toBe(true)
    expect(result.status).toBe('error')
    expect(JSON.stringify(result)).not.toContain('fixture-private-value')
  })

  it('caches rejected token fingerprint on 401 and skips duplicate API calls', async () => {
    const fetchMock = vi.fn(async () => new Response('Unauthorized', { status: 401 }))
    const readCreds = vi.fn(async () => ({
      token: 'expired-cursor-token',
      accountLabel: 'dev@example.com',
      planLabel: 'Pro',
      backendUrl: CURSOR_DEFAULT_BACKEND_URL
    }))

    const first = await fetchCursorQuota({
      readCredentials: readCreds,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 10_000
    })
    expect(first.status).toBe('error')
    expect(first.errorCode).toBe('token_expired')
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const second = await fetchCursorQuota({
      readCredentials: readCreds,
      fetchImpl: fetchMock as unknown as typeof fetch,
      now: () => 20_000
    })
    expect(second.errorCode).toBe('token_expired')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('parses Retry-After on 429 and fetches usage + plan info on 200', async () => {
    const rateLimitedFetch = vi.fn(
      async () =>
        new Response('Too Many Requests', { status: 429, headers: { 'retry-after': '90' } })
    )
    const limited = await fetchCursorQuota({
      readCredentials: async () => ({
        token: 'tok-1',
        accountLabel: 'dev@example.com',
        planLabel: null,
        backendUrl: CURSOR_DEFAULT_BACKEND_URL
      }),
      fetchImpl: rateLimitedFetch as unknown as typeof fetch,
      now: () => 10_000
    })
    expect(limited.status).toBe('error')
    expect(limited.errorCode).toBe('rate_limited')
    expect(limited.retryAt).toBe(100_000)

    const okFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/GetPlanInfo')) {
        return new Response(JSON.stringify({ planInfo: { planName: 'ultra' } }), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          billingCycleEnd: '1796400000000',
          planUsage: { totalPercentUsed: 24.2, autoPercentUsed: 12, apiPercentUsed: 30 }
        }),
        { status: 200 }
      )
    })

    const ok = await fetchCursorQuota({
      readCredentials: async () => ({
        token: 'tok-2',
        accountLabel: 'dev@example.com',
        planLabel: 'Pro',
        backendUrl: CURSOR_DEFAULT_BACKEND_URL
      }),
      fetchImpl: okFetch as unknown as typeof fetch,
      now: () => 50_000
    })
    expect(ok.status).toBe('ok')
    expect(ok.planLabel).toBe('Ultra')
    expect(ok.accountLabel).toBe('dev@example.com')
    expect(ok.buckets.map((b) => [b.id, b.usedPercent])).toEqual([
      ['monthly', 24],
      ['auto', 12],
      ['api', 30]
    ])
  })
})
