import type { MessageOrigin } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentTurnInput } from '@cowoo/agent-engine'
import { prependSessionHistory } from '../db/pi-history.js'
import { prependWooHistory } from '../woo/woo-history.js'
import { memoryTurnReplayFloor } from './memory-session-policy.js'

export function withAuthorizedHistory(
  db: DatabaseSync,
  input: AgentTurnInput,
  options: {
    readonly woo: boolean
    readonly threadId: string
    readonly agentId: string
    readonly responseId: string
    readonly requestId?: string
    readonly origin: MessageOrigin | undefined
    readonly internal: boolean
  }
): AgentTurnInput {
  const { origin, internal, woo } = options
  const ownerChat = !internal && (!origin || origin.senderTrustTier === 'owner')
  if (input.resumeHandle || origin?.nativeGroupBotId || (woo && !ownerChat)) {
    return input
  }

  const replayFloor = memoryTurnReplayFloor(input.turnKey)
  const historyOptions = replayFloor === null ? undefined : { sinceExclusive: replayFloor }
  const prompt = options.woo
    ? prependWooHistory(db, options.responseId, options.requestId, input.prompt, historyOptions)
    : prependSessionHistory(db, options.threadId, options.agentId, input.prompt, historyOptions)
  return { ...input, prompt }
}
