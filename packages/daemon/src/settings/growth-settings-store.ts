import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  createDefaultGrowthSettings,
  GrowthSettingsSchema,
  UpdateGrowthSettingsInputSchema,
  type GrowthSettings,
  type UpdateGrowthSettingsInput
} from '@cowoo/shared'
import type { CowooPaths } from '../paths/cowoo-paths.js'

async function writeAtomicSettingsFile(filePath: string, value: GrowthSettings): Promise<void> {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })
  const temporary = join(dir, `.growth-settings-${randomUUID()}.tmp`)
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600
    })
    await rename(temporary, filePath)
  } finally {
    await rm(temporary, { force: true })
  }
}

export class GrowthSettingsStore {
  private readonly filePath: string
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

  async update(patch: UpdateGrowthSettingsInput): Promise<GrowthSettings> {
    const validatedPatch = UpdateGrowthSettingsInputSchema.parse(patch)
    const next = GrowthSettingsSchema.parse({
      ...this.cached,
      ...(validatedPatch.autoDistillEnabled !== undefined && {
        autoDistillEnabled: validatedPatch.autoDistillEnabled
      }),
      ...(validatedPatch.idleWindowMinutes !== undefined && {
        idleWindowMinutes: validatedPatch.idleWindowMinutes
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
  }
}
