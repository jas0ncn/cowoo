import { validateTurnReasoning } from '@cowoo/agent-engine'
import { agentPermissionModes, ChiefSettingsSchema, type ChiefSettings } from '@cowoo/shared'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { SettingsWriteQueue, writeAtomicSettingsFile } from './settings-file.js'

export class InvalidChiefSettingsError extends Error {}

export class ChiefSettingsStore {
  private readonly writes = new SettingsWriteQueue()

  private constructor(
    private readonly filePath: string,
    private cached: ChiefSettings
  ) {}

  static async open(paths: CowooPaths): Promise<ChiefSettingsStore> {
    const filePath = join(paths.rootDir, 'chief-settings.json')
    const defaults: ChiefSettings = {
      engine: null,
      model: null,
      permissionMode: 'ask',
      reasoning: null,
      projectDirectory: join(homedir(), 'Cowoo'),
      dailyReviewEnabled: false,
      dailyReviewTime: '09:00'
    }
    const content = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    let settings = defaults
    if (content !== null) {
      try {
        const parsed = ChiefSettingsSchema.safeParse(JSON.parse(content))
        if (parsed.success) settings = parsed.data
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
      }
    }
    return new ChiefSettingsStore(filePath, settings)
  }

  get(): ChiefSettings {
    return structuredClone(this.cached)
  }

  replace(settings: ChiefSettings): Promise<ChiefSettings> {
    if (!isAbsolute(settings.projectDirectory)) {
      throw new InvalidChiefSettingsError('Project directory must be an absolute path.')
    }
    if (settings.engine) {
      if (!agentPermissionModes(settings.engine).includes(settings.permissionMode)) {
        throw new InvalidChiefSettingsError(
          'The selected engine does not support this permission mode.'
        )
      }
      validateTurnReasoning(settings.engine, settings.model, settings.reasoning)
    } else if (settings.model || settings.reasoning || settings.permissionMode !== 'ask') {
      throw new InvalidChiefSettingsError('Select an engine before changing runtime settings.')
    }
    return this.writes.run(async () => {
      await writeAtomicSettingsFile(this.filePath, settings)
      this.cached = settings
      return this.get()
    })
  }
}
