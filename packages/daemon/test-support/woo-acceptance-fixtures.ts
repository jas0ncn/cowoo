import { ClaudeSdkAdapter, type AgentTurnInput } from '@cowoo/agent-engine'
import {
  FeishuConnectorProvider,
  normalizeFeishuMessageEvent,
  type ConnectorStreamHandlers,
  type FeishuRawMessageEvent
} from '@cowoo/connector'
import type { UnifiedAgentEvent } from '@cowoo/shared'
import { vi } from 'vitest'

type ScriptedTurn = (input: AgentTurnInput) => AsyncIterable<UnifiedAgentEvent>

export function scriptAcceptanceEngine(...scripts: ScriptedTurn[]) {
  const runTurn = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* (input) {
      const script = scripts.shift()
      if (!script) throw new Error('Unexpected engine turn')
      yield* script(input)
    })
  return runTurn
}

export function fakeAcceptanceFeishu(
  responses: ReadonlyMap<string, () => Response>,
  localDaemonOrigin?: () => string
) {
  const streams = new Map<string, ConnectorStreamHandlers>()
  vi.spyOn(FeishuConnectorProvider.prototype, 'connectBotStream').mockImplementation(
    async (botId, _credentials, handlers) => {
      streams.set(botId, handlers)
      handlers.onStatusChange('connected', null)
      return {
        close() {
          streams.delete(botId)
          handlers.onStatusChange('disconnected', null)
        }
      }
    }
  )

  const requests: Request[] = []
  const unansweredRequests: string[] = []
  const localFetch = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init)
    if (new URL(request.url).origin === localDaemonOrigin?.()) {
      return localFetch(request, { redirect: 'error' })
    }
    requests.push(request)
    const key = `${request.method} ${request.url}`
    const response = responses.get(key)
    if (response) return response()
    unansweredRequests.push(key)
    throw new Error(`Unexpected network request: ${key}`)
  })

  return {
    requests,
    unansweredRequests,
    async receive(botId: string, event: FeishuRawMessageEvent) {
      const normalized = normalizeFeishuMessageEvent(botId, event)
      const stream = streams.get(botId)
      if (!normalized || !stream) throw new Error('Invalid event or missing test bot stream')
      await stream.onMessage(normalized)
    }
  }
}
