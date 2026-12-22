import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { ThreadTurnRequest } from './thread-turn-input.js'
import type { PendingInteractionRegistry } from './pending-interaction-registry.js'

export async function confirmLegacyPiSession(
  deps: ThreadTurnRunnerDeps,
  params: ThreadTurnRequest,
  interactionRegistry: PendingInteractionRegistry,
  signal: AbortSignal
) {
  const { thread, agent, agentMessage: message } = params
  const legacy = deps.db
    .prepare(
      'SELECT 1 FROM legacy_pi_sessions WHERE thread_id = ? AND agent_id = ? AND consent_at IS NULL'
    )
    .get(thread.id, agent.id)
  if (legacy) {
    const decision = await interactionRegistry.requestLocalApproval(
      {
        threadId: thread.id,
        messageId: message.id,
        agentId: agent.id,
        title: 'Start a new Pi session',
        action: 'start_pi_rpc_session',
        detail:
          "Start an independent Pi session with recent messages from this agent's conversation. Cowoo keeps the original ACP session reference.",
        options: [
          { id: 'allow_once', label: 'Start new session', kind: 'allow_once' },
          { id: 'deny', label: 'Cancel', kind: 'deny' }
        ],
        signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)])
      },
      (interaction) => deps.broadcast({ kind: 'interaction_requested', interaction })
    )

    signal.throwIfAborted()
    if (decision !== 'allow_once') throw new Error('A new Pi session requires your confirmation.')
    deps.db
      .prepare('UPDATE legacy_pi_sessions SET consent_at = ? WHERE thread_id = ? AND agent_id = ?')
      .run(Date.now(), thread.id, agent.id)
  }
}
