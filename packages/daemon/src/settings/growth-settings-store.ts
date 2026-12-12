import { SettingsWriteQueue, writeAtomicSettingsFile } from './settings-file.js'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createDefaultGrowthSettings,
  GrowthSettingsSchema,
  UpdateGrowthSettingsInputSchema,
  type GrowthSettings,
  type UpdateGrowthSettingsInput
} from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'

export class GrowthSettingsStore {
  private readonly filePath: string
  private readonly writes = new SettingsWriteQueue()
  private cached: GrowthSettings

  constructor(paths: CowooPaths) {
    this.filePath = join(paths.rootDir, 'growth-settings.json')
    this.cached = this.loadFromDisk()
  }

  private loadFromDisk(): GrowthSettings {
    if (!existsSync(this.filePath)) {
      return createDefaultGrowthSettings()
    }
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8'))
      const parsed = GrowthSettingsSchema.safeParse(raw)
      if (parsed.success) {
        return parsed.data
      }
    } catch {
      // Fall back to defaults on corrupted file.
    }
    return createDefaultGrowthSettings()
  }

  get(): GrowthSettings {
    return structuredClone(this.cached)
  }

  update(patch: UpdateGrowthSettingsInput): Promise<GrowthSettings> {
    return this.writes.run(async () => {
      const validatedPatch = UpdateGrowthSettingsInputSchema.parse(patch)
      const next = GrowthSettingsSchema.parse({
        ...this.cached,
        ...(validatedPatch.autoDistillEnabled !== undefined && {
          autoDistillEnabled: validatedPatch.autoDistillEnabled
        }),
        ...(validatedPatch.engineMode !== undefined && { engineMode: validatedPatch.engineMode }),
        ...(validatedPatch.customEngine !== undefined && {
          customEngine: validatedPatch.customEngine
        }),
        ...(validatedPatch.customModel !== undefined && {
          customModel: validatedPatch.customModel
        })
      })
      await writeAtomicSettingsFile(this.filePath, next)
      this.cached = next
      return this.get()
    })
  }
}
