import { SettingsWriteQueue, writeAtomicSettingsFile } from './settings-file.js'
import { realpath } from 'node:fs/promises'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { CowooPaths } from '../paths/cowoo-paths.js'

interface PersistedSkillSettings {
  disabledPaths: string[]
}

function canonicalizeSkillPath(skillPath: string): string {
  try {
    return realpathSync(skillPath)
  } catch {
    return skillPath
  }
}

export class SkillSettingsStore {
  private readonly filePath: string
  private readonly writes = new SettingsWriteQueue()
  private disabledPaths: Set<string>

  constructor(paths: CowooPaths) {
    this.filePath = join(paths.rootDir, 'skill-settings.json')
    this.disabledPaths = this.loadFromDisk()
  }

  private loadFromDisk(): Set<string> {
    if (!existsSync(this.filePath)) return new Set()
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<PersistedSkillSettings>
      if (!Array.isArray(raw.disabledPaths)) return new Set()
      return new Set(
        raw.disabledPaths
          .filter((item): item is string => typeof item === 'string' && item.length > 0)
          .map(canonicalizeSkillPath)
      )
    } catch {
      return new Set()
    }
  }

  isCanonicalPathEnabled(path: string): boolean {
    return !this.disabledPaths.has(path)
  }

  async isEnabled(skillPath: string): Promise<boolean> {
    return this.isCanonicalPathEnabled(await realpath(skillPath).catch(() => skillPath))
  }

  setEnabled(skillPath: string, enabled: boolean): Promise<boolean> {
    return this.writes.run(async () => {
      const canonical = await realpath(skillPath).catch(() => skillPath)
      const next = new Set(this.disabledPaths)
      if (enabled) next.delete(canonical)
      else next.add(canonical)
      const payload: PersistedSkillSettings = {
        disabledPaths: [...next].toSorted((a, b) => a.localeCompare(b))
      }
      await writeAtomicSettingsFile(this.filePath, payload)
      this.disabledPaths = next
      return enabled
    })
  }
}
