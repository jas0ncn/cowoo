import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  EngineKindSchema,
  EngineModelCatalogSchema,
  type EngineKind,
  type EngineModelCatalog
} from '@cowoo/shared'
import { z } from 'zod'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { SettingsWriteQueue, writeAtomicSettingsFile } from '../settings/settings-file.js'

const StoredModelCatalogSchema = z.object({
  catalog: EngineModelCatalogSchema,
  lastSyncedAt: z.number().int().nonnegative(),
  fingerprint: z.string().min(1)
})
const StoredModelCatalogMapSchema = z.record(EngineKindSchema, StoredModelCatalogSchema)

export interface StoredModelCatalog {
  readonly catalog: EngineModelCatalog
  readonly lastSyncedAt: number
  readonly fingerprint: string
}

export class ModelCatalogStore {
  private static readonly stores = new WeakMap<CowooPaths, ModelCatalogStore>()

  static forPaths(paths: CowooPaths): ModelCatalogStore {
    let store = this.stores.get(paths)
    if (!store) {
      store = new ModelCatalogStore(paths)
      this.stores.set(paths, store)
    }
    return store
  }

  private readonly filePath: string
  private readonly writes = new SettingsWriteQueue()
  private cached: Partial<Record<EngineKind, StoredModelCatalog>>

  constructor(paths: CowooPaths) {
    this.filePath = join(paths.rootDir, 'model-catalogs.json')
    this.cached = this.loadFromDisk()
  }

  private loadFromDisk(): Partial<Record<EngineKind, StoredModelCatalog>> {
    if (!existsSync(this.filePath)) return {}
    try {
      const parsed = StoredModelCatalogMapSchema.safeParse(
        JSON.parse(readFileSync(this.filePath, 'utf8'))
      )
      if (!parsed.success) return {}
      const result: Partial<Record<EngineKind, StoredModelCatalog>> = {}
      for (const [engine, entry] of Object.entries(parsed.data)) {
        if (entry && entry.catalog.engine === engine) {
          result[engine as EngineKind] = entry
        }
      }
      return result
    } catch {
      return {}
    }
  }

  getAll(): Partial<Record<EngineKind, StoredModelCatalog>> {
    return structuredClone(this.cached)
  }

  get(engine: EngineKind): StoredModelCatalog | undefined {
    const entry = this.cached[engine]
    return entry ? structuredClone(entry) : undefined
  }

  set(engine: EngineKind, entry: StoredModelCatalog): Promise<void> {
    return this.writes.run(async () => {
      const next = { ...this.cached, [engine]: entry }
      await writeAtomicSettingsFile(this.filePath, next)
      this.cached = next
    })
  }

  remove(engine: EngineKind): Promise<void> {
    return this.writes.run(async () => {
      if (!this.cached[engine]) return
      const next = { ...this.cached }
      delete next[engine]
      await writeAtomicSettingsFile(this.filePath, next)
      this.cached = next
    })
  }
}
