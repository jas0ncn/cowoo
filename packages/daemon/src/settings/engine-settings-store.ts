import { SettingsWriteQueue, writeAtomicSettingsFile } from './settings-file.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  createDefaultEngineCliSettings,
  EngineKindSchema,
  EngineCliSettingsSchema,
  type CreateCustomEngineInput,
  type AllEngineCliSettings,
  type EngineCliSettings,
  type EngineKind,
  type EngineManagedInstallation,
  type UpdateEngineCliSettingsInput
} from '@cowoo/shared'
import { validateTurnReasoning } from '@cowoo/agent-engine'
import type { CowooPaths } from '../paths/cowoo-paths.js'

export class EngineSettingsStore {
  private readonly filePath: string
  private readonly writes = new SettingsWriteQueue()
  private cached: AllEngineCliSettings

  constructor(paths: CowooPaths) {
    this.filePath = join(paths.rootDir, 'engine-settings.json')
    this.cached = this.loadFromDisk()
  }

  private loadFromDisk(): AllEngineCliSettings {
    const defaults = createDefaultEngineCliSettings()
    if (!existsSync(this.filePath)) {
      return defaults
    }
    let raw: Record<string, unknown>
    try {
      raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Record<string, unknown>
      if (!raw || typeof raw !== 'object') return defaults
    } catch {
      return defaults
    }

    const needsPiMigration = raw.pi !== undefined && raw.piRpcSettingsVersion !== 1
    if (needsPiMigration) {
      const previous = EngineCliSettingsSchema.safeParse(raw.pi)
      const settings = previous.data
      const review =
        !!settings &&
        Boolean(
          settings.executableOverride ||
          settings.extraArgs ||
          settings.defaultModel ||
          settings.defaultReasoning ||
          Object.keys(settings.env).length
        )
      const backup = join(dirname(this.filePath), 'engine-settings.before-pi-rpc.json')
      if (!existsSync(backup)) this.writeSettingsFile(backup, raw)
      raw.pi = { ...defaults.pi, enabled: (settings?.enabled ?? true) && !review }
    }

    const saved: Partial<AllEngineCliSettings> = {}
    for (const key of Object.keys(raw)) {
      const id = EngineKindSchema.safeParse(key)
      if (!id.success) continue
      const engine = id.data
      const entry = raw[engine]
      if (entry && typeof entry === 'object') {
        const parsed = EngineCliSettingsSchema.safeParse({
          ...defaults[engine],
          ...(entry as Record<string, unknown>)
        })
        if (parsed.success) {
          saved[engine] = parsed.data
        }
      }
    }
    for (const engine of Object.keys(defaults) as EngineKind[]) {
      saved[engine] ??= defaults[engine]
    }
    const result = saved as AllEngineCliSettings
    if (needsPiMigration)
      this.writeSettingsFile(this.filePath, { ...result, piRpcSettingsVersion: 1 })
    return result
  }

  private writeSettingsFile(path: string, value: Record<string, unknown>): void {
    mkdirSync(dirname(path), { recursive: true })
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' })
      renameSync(temporary, path)
    } finally {
      rmSync(temporary, { force: true })
    }
  }

  private persist(settings: AllEngineCliSettings): Promise<void> {
    return writeAtomicSettingsFile(this.filePath, { ...settings, piRpcSettingsVersion: 1 })
  }

  createCustom(input: CreateCustomEngineInput): Promise<boolean> {
    return this.writes.run(async () => {
      const engine = `custom:${input.name}` as const
      if (this.cached[engine]) return false
      await this.applyUpdate(engine, {
        executableOverride: input.executableOverride,
        extraArgs: input.extraArgs,
        env: input.env
      })
      return true
    })
  }

  reorder(order: readonly EngineKind[]): Promise<boolean> {
    return this.writes.run(async () => {
      if (order.some((id) => !Object.hasOwn(this.cached, id))) return false
      const next = Object.assign(
        Object.fromEntries(order.map((id) => [id, this.cached[id]])),
        this.cached
      ) as AllEngineCliSettings
      const previousOrder = Object.keys(this.cached)
      if (Object.keys(next).every((key, i) => key === previousOrder[i])) return true
      await this.persist(next)
      this.cached = next
      return true
    })
  }

  getAll(): AllEngineCliSettings {
    return structuredClone(this.cached)
  }

  get(engine: EngineKind): EngineCliSettings {
    if (!this.cached[engine]) throw new Error(`Unknown engine: ${engine}`)
    return structuredClone(this.cached[engine])
  }

  setManagedInstallation(
    engine: EngineKind,
    installation: EngineManagedInstallation | undefined,
    select: boolean
  ): Promise<void> {
    return this.writes.run(async () => {
      const current = this.get(engine)
      const settings = {
        ...this.cached,
        [engine]: {
          ...current,
          managedInstallation: installation,
          preferredSource: installation
            ? select
              ? 'managed'
              : current.preferredSource
            : 'external',
          enabled: select || current.enabled
        }
      } satisfies AllEngineCliSettings
      await this.persist(settings)
      this.cached = settings
    })
  }

  adoptLegacyInstallation(
    engine: EngineKind,
    executablePath: string,
    version: string
  ): Promise<void> {
    return this.writes.run(async () => {
      const current = this.get(engine)
      if (current.managedInstallation || current.executableOverride !== executablePath) return
      const settings = {
        ...this.cached,
        [engine]: {
          ...current,
          executableOverride: '',
          preferredSource: 'managed' as const,
          managedInstallation: { executablePath, version, legacyExecutablePath: executablePath }
        }
      }
      await this.persist(settings)
      this.cached = settings
    })
  }

  update(engine: EngineKind, patch: UpdateEngineCliSettingsInput): Promise<EngineCliSettings> {
    return this.writes.run(() => this.applyUpdate(engine, patch))
  }

  private async applyUpdate(
    engine: EngineKind,
    patch: UpdateEngineCliSettingsInput
  ): Promise<EngineCliSettings> {
    const current = this.cached[engine]
    const defaultModel =
      patch.defaultModel !== undefined ? patch.defaultModel : (current?.defaultModel ?? null)
    validateTurnReasoning(engine, defaultModel, patch.defaultReasoning)
    const defaultReasoning =
      patch.defaultReasoning === undefined && defaultModel === current?.defaultModel
        ? current.defaultReasoning
        : patch.defaultReasoning
    const next = EngineCliSettingsSchema.parse({
      ...current,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.executableOverride !== undefined
        ? { executableOverride: patch.executableOverride }
        : {}),
      ...(patch.preferredSource !== undefined ? { preferredSource: patch.preferredSource } : {}),
      ...(patch.extraArgs !== undefined ? { extraArgs: patch.extraArgs } : {}),
      defaultModel,
      defaultReasoning,
      ...(patch.autoApprove !== undefined ? { autoApprove: patch.autoApprove } : {}),
      ...(patch.env !== undefined ? { env: patch.env } : {})
    })
    const settings = { ...this.cached }
    if (current?.enabled === false && next.enabled) delete settings[engine]
    settings[engine] = next
    await this.persist(settings)
    this.cached = settings
    return this.get(engine)
  }
}
