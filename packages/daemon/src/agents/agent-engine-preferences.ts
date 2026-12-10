import { defaultAgentPermission, type Agent, type TurnReasoning } from '@cowoo/shared'
import { resolveTurnModel } from '@cowoo/agent-engine'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'

export function currentAgentPermission(
  deps: { readonly engineSettingsStore?: EngineSettingsStore },
  agent: Agent
) {
  return (
    agent.permissionMode ??
    defaultAgentPermission(
      agent.engine,
      deps.engineSettingsStore?.get(agent.engine).autoApprove ?? true
    )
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
