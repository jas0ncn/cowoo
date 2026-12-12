import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from './engine-settings-store.js'

describe('EngineSettingsStore', () => {
  it('returns sensible defaults and persists per-engine updates across reloads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-engine-settings-'))
    try {
      const paths = resolveCowooPaths(dir)
      const store = new EngineSettingsStore(paths)
      expect(store.get('claude').enabled).toBe(true)
      expect(store.get('acp_custom').enabled).toBe(false)

      await store.update('claude', {
        enabled: false,
        executableOverride: '/custom/bin/claude',
        extraArgs: '--verbose',
        defaultModel: 'auto/gpt-6.1-terra',
        autoApprove: false,
        env: { FOO: 'bar' }
      })

      const reloaded = new EngineSettingsStore(paths)
      expect(reloaded.get('claude')).toEqual({
        enabled: false,
        executableOverride: '/custom/bin/claude',
        extraArgs: '--verbose',
        defaultModel: 'auto/gpt-6.1-terra',
        autoApprove: false,
        env: { FOO: 'bar' }
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('serializes concurrent changes and continues after a rejected write', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-concurrent-settings-'))
    try {
      const paths = resolveCowooPaths(dir)
      const store = new EngineSettingsStore(paths)
      const results = await Promise.allSettled([
        store.update('codex', { autoApprove: true }),
        store.update('codex', { defaultReasoning: 'invalid' as never }),
        store.update('claude', { enabled: false })
      ])
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
      const saved = new EngineSettingsStore(paths)
      expect(saved.get('codex').autoApprove).toBe(true)
      expect(saved.get('claude').enabled).toBe(false)
      expect(saved.getAll()).toEqual(store.getAll())
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('archives incompatible Pi ACP settings and reads native settings on subsequent restarts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-pi-settings-'))
    const paths = resolveCowooPaths(dir)
    const legacy = {
      pi: {
        executableOverride: '/legacy/pi-acp',
        extraArgs: '--legacy',
        defaultModel: 'legacy',
        env: { FROM_ACP: '1' }
      }
    }
    const backup = join(dir, 'engine-settings.before-pi-rpc.json')

    try {
      writeFileSync(join(dir, 'engine-settings.json'), JSON.stringify(legacy))
      const store = new EngineSettingsStore(paths)
      expect(store.get('pi')).toMatchObject({
        enabled: false,
        executableOverride: '',
        extraArgs: '',
        defaultModel: null,
        env: {}
      })
      expect(JSON.parse(readFileSync(backup, 'utf8'))).toEqual(legacy)

      await store.update('pi', { enabled: true, executableOverride: '/new/pi' })
      expect(new EngineSettingsStore(paths).get('pi')).toMatchObject({
        enabled: true,
        executableOverride: '/new/pi'
      })
      expect(JSON.parse(readFileSync(backup, 'utf8'))).toEqual(legacy)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
