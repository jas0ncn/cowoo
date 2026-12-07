import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from './engine-settings-store.js'

describe('EngineSettingsStore', () => {
  it('returns sensible defaults and persists per-engine updates across reloads', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-engine-settings-'))
    try {
      const paths = resolveCowooPaths(dir)
      const store = new EngineSettingsStore(paths)
      expect(store.get('claude').enabled).toBe(true)
      expect(store.get('acp_custom').enabled).toBe(false)

      store.update('claude', {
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

  it('archives incompatible Pi ACP settings and reads native settings on subsequent restarts', () => {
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

      store.update('pi', { enabled: true, executableOverride: '/new/pi' })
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
