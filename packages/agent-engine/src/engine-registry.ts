import { homedir } from 'node:os'
import {
  agentPermissionModes,
  configuredEngineExecutable,
  enginePreset,
  mapEngineKinds,
  type EngineCliSettings,
  type EngineKind,
  type EngineModelCatalog,
  type TransportKind,
  type TurnReasoning
} from '@cowoo/shared'
import { loadAgyCatalog, refreshAntigravityModels } from './acp/antigravity-models.js'
import { refreshCursorModels } from './acp/cursor-models.js'
import { refreshDeepSeekHarnessModels } from './acp/deepseek-harness-models.js'
import { refreshOpenCodeModels } from './acp/opencode-models.js'
import { loadClaudeModelCatalog, refreshClaudeModels } from './claude-code/claude-models.js'
import {
  loadCodexModelCatalog,
  refreshCodexModels,
  resolveCodexReasoning
} from './codex/codex-models.js'
import {
  loadTraeModelCatalog,
  refreshTraeModels,
  resolveTraeReasoning
} from './codex/trae-models.js'
import {
  antigravityRelease,
  cursorRelease,
  npmRelease,
  opencodeRelease,
  traeRelease
} from './engine-releases.js'
import { refreshPiModels } from './pi-rpc/pi-models.js'
import { resolveCliExecutable } from './resolve-cli-executable.js'
import type { EngineNodeExecutableResolver } from './engine-adapter-contract.js'

interface EngineModelProvider {
  readonly load?: (homeDir: string) => EngineModelCatalog | Promise<EngineModelCatalog>
  readonly refresh: (
    executable: string,
    settings: EngineCliSettings,
    nodeExecutable?: string
  ) => Promise<EngineModelCatalog>
}

interface AgentEngine {
  readonly transport: TransportKind
  readonly command: string | null
  readonly args: readonly string[]
  readonly permissionModes: ReturnType<typeof agentPermissionModes>
  readonly latestVersion?: () => Promise<string | undefined> | undefined
  readonly models?: EngineModelProvider
  readonly resolveReasoning?: (
    model: string | null,
    preferences: readonly (TurnReasoning | null | undefined)[]
  ) => { model: string | null; effort?: string }
}

let piCatalog: EngineModelCatalog = { engine: 'pi', defaultModel: null, models: [] }

function simpleEffortResolver(
  model: string | null,
  preferences: readonly (TurnReasoning | null | undefined)[]
): { model: string | null; effort?: string } {
  const match = preferences.find(
    (preference) => preference?.effort && (model === null || preference.model === model)
  )
  return match ? { model: match.model, effort: match.effort } : { model }
}

const capabilities: Partial<
  Record<EngineKind, Pick<AgentEngine, 'models' | 'resolveReasoning' | 'latestVersion'>>
> = {
  claude: {
    latestVersion: npmRelease('@anthropic-ai/claude-code'),
    models: { load: loadClaudeModelCatalog, refresh: refreshClaudeModels },
    resolveReasoning: simpleEffortResolver
  },
  cursor: {
    latestVersion: cursorRelease,
    models: { refresh: refreshCursorModels },
    resolveReasoning: simpleEffortResolver
  },
  deepseek_harness: {
    models: { refresh: refreshDeepSeekHarnessModels },
    resolveReasoning: simpleEffortResolver
  },
  codex: {
    latestVersion: npmRelease('@openai/codex'),
    models: { load: loadCodexModelCatalog, refresh: refreshCodexModels },
    resolveReasoning: resolveCodexReasoning
  },
  antigravity: {
    latestVersion: antigravityRelease,
    models: { load: loadAgyCatalog, refresh: refreshAntigravityModels },
    resolveReasoning: simpleEffortResolver
  },
  opencode: {
    latestVersion: opencodeRelease,
    models: { refresh: refreshOpenCodeModels },
    resolveReasoning: simpleEffortResolver
  },
  trae: {
    latestVersion: traeRelease,
    models: { load: loadTraeModelCatalog, refresh: refreshTraeModels },
    resolveReasoning: resolveTraeReasoning
  },
  pi: {
    latestVersion: npmRelease('@earendil-works/pi-coding-agent'),
    models: { load: () => piCatalog, refresh: refreshPiModels },
    resolveReasoning: (model, preferences) => {
      const effectiveModel = model ?? piCatalog.defaultModel
      const match = preferences.find((preference) => preference?.model === effectiveModel)
      return match ? { model: match.model, effort: match.effort } : { model }
    }
  }
}

export function agentEngine(engine: EngineKind): AgentEngine {
  return {
    ...enginePreset(engine),
    permissionModes: agentPermissionModes(engine),
    ...capabilities[engine]
  }
}

export async function loadAllEngineModelCatalogs(
  homeDir = homedir()
): Promise<Record<EngineKind, EngineModelCatalog>> {
  const entries = Object.entries(
    mapEngineKinds(async (engine) => {
      return (
        agentEngine(engine).models?.load?.(homeDir) ?? { engine, defaultModel: null, models: [] }
      )
    })
  )

  return Object.fromEntries(
    await Promise.all(entries.map(async ([engine, catalog]) => [engine, await catalog]))
  )
}

export async function refreshEngineModels(
  engine: EngineKind,
  settings: EngineCliSettings,
  resolveNodeExecutable?: EngineNodeExecutableResolver,
  signal?: AbortSignal
): Promise<EngineModelCatalog> {
  const { command, models } = agentEngine(engine)
  if (!command || !models) throw new Error('Model discovery is not supported for this engine.')

  const executable = await resolveCliExecutable(
    command,
    configuredEngineExecutable(settings),
    settings.env
  )
  if (!executable) throw new Error(`Executable not found: ${command}`)

  const nodeExecutable = await resolveNodeExecutable?.(engine, signal)
  const catalog = await models.refresh(executable, settings, nodeExecutable)
  if (engine === 'pi') piCatalog = catalog

  return catalog
}
