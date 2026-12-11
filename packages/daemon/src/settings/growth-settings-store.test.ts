import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { GrowthSettingsStore } from './growth-settings-store.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('GrowthSettingsStore', () => {
  it('returns default growth settings and persists updates atomically with 0o600', async () => {
    const root = makeTempDir('cowoo-growth-settings-')
    const paths = resolveCowooPaths(root)
    const store = new GrowthSettingsStore(paths)

    expect(store.get()).toEqual({
      autoDistillEnabled: true,
      engineMode: 'agent_default',
      customEngine: null,
      customModel: null
    })

    const updated = await store.update({
      autoDistillEnabled: false,
      engineMode: 'custom',
      customEngine: 'codex',
      customModel: 'gpt-5.4-mini'
    })

    expect(updated).toEqual({
      autoDistillEnabled: false,
      engineMode: 'custom',
      customEngine: 'codex',
      customModel: 'gpt-5.4-mini'
    })

    const settingsFile = join(paths.rootDir, 'growth-settings.json')
    expect(statSync(settingsFile).mode & 0o777).toBe(0o600)

    const reloaded = new GrowthSettingsStore(paths)
    expect(reloaded.get()).toEqual(updated)
  })

  it('falls back on corrupted JSON and ignores the retired idleWindowMinutes field', async () => {
    const root = makeTempDir('cowoo-growth-settings-corrupt-')
    const paths = resolveCowooPaths(root)
    const file = join(paths.rootDir, 'growth-settings.json')
    writeFileSync(file, '{not-valid-json')
    expect(new GrowthSettingsStore(paths).get().autoDistillEnabled).toBe(true)

    writeFileSync(file, JSON.stringify({ autoDistillEnabled: false, idleWindowMinutes: 15 }))
    const legacy = new GrowthSettingsStore(paths).get()
    expect(legacy.autoDistillEnabled).toBe(false)
    expect(legacy).not.toHaveProperty('idleWindowMinutes')
  })
})
