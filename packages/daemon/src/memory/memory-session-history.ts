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
    readonly skip: boolean
  }
): AgentTurnInput {
  if (input.resumeHandle || options.skip) {
    return input
  }

  const replayFloor = memoryTurnReplayFloor(input.turnKey)
  const historyOptions = replayFloor === null ? undefined : { sinceExclusive: replayFloor }
  const prompt = options.woo
    ? prependWooHistory(db, options.responseId, options.requestId, input.prompt, historyOptions)
    : prependSessionHistory(db, options.threadId, options.agentId, input.prompt, historyOptions)
  return { ...input, prompt }
}
