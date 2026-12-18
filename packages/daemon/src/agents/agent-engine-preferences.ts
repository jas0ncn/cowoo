import type { Agent, TurnReasoning } from '@cowoo/shared'
import { resolveEngineDefaultPermission, resolveTurnModel } from '@cowoo/agent-engine'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'

export function currentAgentPermission(
  deps: { readonly engineSettingsStore?: EngineSettingsStore },
  agent: Agent
) {
  return (
    agent.permissionMode ??
    resolveEngineDefaultPermission(agent.engine, deps.engineSettingsStore?.get(agent.engine))
  )
}
export function currentAgentTurnModel(
  deps: { readonly engineSettingsStore?: EngineSettingsStore },
  agent: Agent,
  reasoning?: TurnReasoning
) {
  const settings = deps.engineSettingsStore?.get(agent.engine)
  return resolveTurnModel(
    agent.engine,
    agent.model ?? settings?.defaultModel ?? null,
    reasoning,
    agent.reasoning,
    settings?.defaultReasoning
  )
}
