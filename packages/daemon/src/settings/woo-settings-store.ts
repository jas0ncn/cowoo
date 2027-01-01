import { validateTurnReasoning } from '@cowoo/agent-engine'
import { agentPermissionModes, WooSettingsSchema, type WooSettings } from '@cowoo/shared'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { SettingsWriteQueue, writeAtomicSettingsFile } from './settings-file.js'

export class InvalidWooSettingsError extends Error {}

export class WooSettingsStore {
  private readonly writes = new SettingsWriteQueue()

  private constructor(
    private readonly filePath: string,
    private cached: WooSettings
  ) {}

  static async open(paths: CowooPaths): Promise<WooSettingsStore> {
    const filePath = join(paths.rootDir, 'woo-settings.json')
    const defaults: WooSettings = {
      engine: null,
      model: null,
      permissionMode: 'ask',
      reasoning: null,
      projectDirectory: join(homedir(), 'Cowoo'),
      dailyReviewEnabled: true,
      dailyReviewTime: '09:00'
    }
    const content = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    let settings = defaults
    if (content !== null) {
      try {
        const parsed = WooSettingsSchema.safeParse(JSON.parse(content))
        if (parsed.success) settings = parsed.data
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
      }
    }
    return new WooSettingsStore(filePath, settings)
  }

  get(): WooSettings {
    return structuredClone(this.cached)
  }

  replace(settings: WooSettings): Promise<WooSettings> {
    return this.patch(() => settings)
  }

  patch(update: (current: WooSettings) => WooSettings): Promise<WooSettings> {
    return this.writes.run(async () => {
      const settings = update(this.get())
      this.validate(settings)
      await writeAtomicSettingsFile(this.filePath, settings)
      this.cached = structuredClone(settings)
      return this.get()
    })
  }

  private validate(settings: WooSettings) {
    if (!isAbsolute(settings.projectDirectory)) {
      throw new InvalidWooSettingsError('Project directory must be an absolute path.')
    }
    if (settings.engine) {
      if (!agentPermissionModes(settings.engine).includes(settings.permissionMode)) {
        throw new InvalidWooSettingsError(
          'The selected engine does not support this permission mode.'
        )
      }
      validateTurnReasoning(settings.engine, settings.model, settings.reasoning)
    } else if (settings.model || settings.reasoning || settings.permissionMode !== 'ask') {
      throw new InvalidWooSettingsError('Select an engine before changing runtime settings.')
    }
  }
}
