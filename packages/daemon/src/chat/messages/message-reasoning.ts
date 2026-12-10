import { validateTurnReasoning } from '@cowoo/agent-engine'
import type { Agent, SendMessageInput, TurnReasoning } from '@cowoo/shared'
import type { EngineSettingsStore } from '../../settings/engine-settings-store.js'

export function resolveMessageReasoning(
  engineSettingsStore: EngineSettingsStore | undefined,
  recipients: readonly Agent[],
  input: SendMessageInput
): ReadonlyMap<string, TurnReasoning> {
  const reasoningByAgent = new Map<string, TurnReasoning>(
    Object.entries(input.reasoningByAgentId ?? {})
  )
  const onlyRecipient = recipients.length === 1 ? recipients[0] : undefined
  if (onlyRecipient && input.reasoning && !reasoningByAgent.has(onlyRecipient.id)) {
    reasoningByAgent.set(onlyRecipient.id, input.reasoning)
  }
  for (const [id, preference] of reasoningByAgent) {
    const agent = recipients.find((recipient) => recipient.id === id)
    if (!agent) throw new Error('Reasoning preferences must target a message recipient.')
    validateTurnReasoning(
      agent.engine,
      agent.model ?? engineSettingsStore?.get(agent.engine).defaultModel ?? null,
      preference
    )
  }
  return reasoningByAgent
}
