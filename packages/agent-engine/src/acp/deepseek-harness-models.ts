import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { enginePreset, type EngineCliSettings, type EngineModelCatalog } from '@cowoo/shared'
import { splitCliArgs } from '../cli-arg-parser.js'
import { probeAcpModelCatalog } from './acp-model-probe.js'

export async function refreshDeepSeekHarnessModels(
  executable: string,
  settings: EngineCliSettings,
  nodeExecutable?: string
): Promise<EngineModelCatalog> {
  const cwd = await mkdtemp(join(tmpdir(), 'cowoo-dsh-models-'))
  try {
    // Keep the probe session out of native history while using the configured providers.
    const patch = join(cwd, 'catalog.yml')
    await writeFile(
      patch,
      JSON.stringify([
        { id: 'session-persistence-jsonl', config: { root: join(cwd, 'sessions') } },
        { id: 'session-projection-cache', disabled: true }
      ])
    )
    return await probeAcpModelCatalog({
      engine: 'deepseek_harness',
      executable,
      args: [
        ...enginePreset('deepseek_harness').args,
        ...splitCliArgs(settings.extraArgs),
        '--patch',
        patch
      ],
      env: settings.env,
      cwd: homedir(),
      sessionCwd: cwd,
      nodeExecutable
    })
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
  }
}
