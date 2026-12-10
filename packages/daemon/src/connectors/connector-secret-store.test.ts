import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ConnectorSecretStore,
  formatSecretHint,
  redactConnectorSecrets
} from './connector-secret-store.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('connector-secret-store', () => {
  it('encrypts and decrypts secrets using AES-256-GCM with 0o600 fallback key file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-conn-sec-'))
    tempDirs.push(dir)
    const keyFile = join(dir, 'connector.key')

    const store = new ConnectorSecretStore({ keyFilePath: keyFile, disableKeychain: true })
    const cipher1 = await store.encrypt('cli_secret_super_value_9981')
    const cipher2 = await store.encrypt('cli_secret_super_value_9981')

    expect(cipher1.startsWith('v1:')).toBe(true)
    expect(cipher1).not.toBe(cipher2)
    expect(cipher1).not.toContain('cli_secret_super_value_9981')

    // Verify a fresh store instance reloads the same persisted key file.
    const reloaded = new ConnectorSecretStore({ keyFilePath: keyFile, disableKeychain: true })
    expect(await reloaded.decrypt(cipher1)).toBe('cli_secret_super_value_9981')
    expect(await reloaded.decrypt(cipher2)).toBe('cli_secret_super_value_9981')

    const info = await stat(keyFile)
    expect(info.mode & 0o777).toBe(0o600)
  })

  it('detects tampered ciphertext and rejects unsupported formats', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-conn-tamper-'))
    tempDirs.push(dir)
    const store = new ConnectorSecretStore({
      keyFilePath: join(dir, 'connector.key'),
      disableKeychain: true
    })

    const cipher = await store.encrypt('my-real-feishu-secret')
    const raw = Buffer.from(cipher.slice(3), 'base64')
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 0xff
    const tampered = `v1:${raw.toString('base64')}`

    await expect(store.decrypt(tampered)).rejects.toThrow()
    await expect(store.decrypt('plain:abc')).rejects.toThrow('Unsupported connector secret format')
  })

  it('formats secret hints safely and deeply redacts secret/token/cipher fields', () => {
    expect(formatSecretHint('short')).toBe('••••')
    expect(formatSecretHint('sec_abcd1234')).toBe('••••1234')

    const redacted = redactConnectorSecrets({
      appId: 'cli_123',
      appSecret: 'super-secret',
      nested: {
        tenant_access_token: 't-xyz',
        secret_ciphertext: 'v1:abc',
        safeField: 'visible'
      },
      items: [{ accessToken: 'tok-1', name: 'ok' }]
    })

    expect(redacted).toEqual({
      appId: 'cli_123',
      appSecret: '[REDACTED]',
      nested: {
        tenant_access_token: '[REDACTED]',
        secret_ciphertext: '[REDACTED]',
        safeField: 'visible'
      },
      items: [{ accessToken: '[REDACTED]', name: 'ok' }]
    })
  })
})
