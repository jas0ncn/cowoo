import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { SkillSettingsStore } from './skill-settings-store.js'

describe('SkillSettingsStore', () => {
  it('defaults skills to enabled, persists toggles, and resolves symlinks consistently', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-skill-settings-'))
    const skillDir = join(root, 'skills', 'demo')
    const linkDir = join(root, 'skills', 'alias')
    mkdirSync(skillDir, { recursive: true })
    const skillFile = join(skillDir, 'SKILL.md')
    writeFileSync(skillFile, '# Demo\n')
    symlinkSync(skillDir, linkDir, 'dir')
    const aliasFile = join(linkDir, 'SKILL.md')

    try {
      const paths = resolveCowooPaths(join(root, 'cowoo-home'))
      const store = new SkillSettingsStore(paths)
      expect(await store.isEnabled(skillFile)).toBe(true)
      expect(await store.isEnabled(aliasFile)).toBe(true)

      await store.setEnabled(aliasFile, false)
      expect(await store.isEnabled(skillFile)).toBe(false)
      expect(await store.isEnabled(aliasFile)).toBe(false)

      const reloaded = new SkillSettingsStore(paths)
      expect(await reloaded.isEnabled(skillFile)).toBe(false)

      await reloaded.setEnabled(skillFile, true)
      expect(await reloaded.isEnabled(aliasFile)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
