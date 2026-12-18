import { buildAcpPromptBlocks } from '../engine-image-blocks.js'
import { engineMentionInput } from '../engine-mention-input.js'
import type {
  AgentTurnImageAttachment,
  AgentTurnInput,
  SteerTurnResult
} from '../engine-adapter-contract.js'
import { JsonRpcRequestError, type JsonRpcStdioClient } from '../jsonrpc-stdio-client.js'

export interface AcpActiveTurn {
  readonly client: JsonRpcStdioClient
  readonly sessionId: string
  readonly signal: AbortSignal
  readonly singleMountName?: string
  readonly steeringSupported: boolean
}

export function acpSteeringSupported(initResult: unknown): boolean {
  if (!initResult || typeof initResult !== 'object') return false
  const meta = (initResult as Record<string, unknown>)['_meta']
  if (!meta || typeof meta !== 'object') return false
  const steering = (meta as Record<string, unknown>)['steering']
  if (!steering || typeof steering !== 'object') return false
  return (steering as Record<string, unknown>)['supported'] === true
}

export class AcpActiveTurns {
  private readonly turns = new Map<string, AcpActiveTurn>()

  begin(
    input: AgentTurnInput,
    client: JsonRpcStdioClient,
    sessionId: string,
    steeringSupported: boolean
  ): () => void {
    const turnKey = input.turnKey
    if (!turnKey) return () => undefined
    const turn: AcpActiveTurn = {
      client,
      sessionId,
      signal: input.signal,
      singleMountName: input.singleMountName,
      steeringSupported
    }
    this.turns.set(turnKey, turn)
    return () => {
      if (this.turns.get(turnKey) === turn) this.turns.delete(turnKey)
    }
  }

  async steer(
    turnKey: string,
    prompt: string,
    cwd: string,
    images?: readonly AgentTurnImageAttachment[]
  ): Promise<SteerTurnResult> {
    const active = this.turns.get(turnKey)
    if (!active?.steeringSupported || active.signal.aborted) return 'rejected'
    const text = engineMentionInput(prompt, cwd, active.singleMountName).text
    const promptBlocks = await buildAcpPromptBlocks(text, images)
    if (active.signal.aborted || this.turns.get(turnKey) !== active) return 'rejected'
    try {
      const response = await active.client.request<{ outcome?: unknown }>(
        '_session/steering',
        { sessionId: active.sessionId, prompt: promptBlocks },
        AbortSignal.any([active.signal, AbortSignal.timeout(10_000)])
      )
      if (response?.outcome === 'injected') return 'accepted'
      if (response?.outcome === 'promptRequired') return 'rejected'
      return 'uncertain'
    } catch (error) {
      return error instanceof JsonRpcRequestError ? 'rejected' : 'uncertain'
    }
  }
}
