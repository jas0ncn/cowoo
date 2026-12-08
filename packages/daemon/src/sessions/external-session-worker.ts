import type { ExternalSessionGroupKey } from '@cowoo/shared'
import { parentPort, workerData } from 'node:worker_threads'
import { AntigravitySessionProvider } from './antigravity-session-provider.js'
import { ClaudeSessionProvider } from './claude-session-provider.js'
import { CodexSessionProvider } from './codex-session-provider.js'
import { CursorSessionProvider } from './cursor-session-provider.js'
import type { ExternalSessionProvider } from './session-provider-contract.js'

export type ExternalSessionMethod = Exclude<keyof ExternalSessionProvider, 'group' | 'sources'>
export interface ExternalSessionRequest {
  readonly id: number
  readonly method: ExternalSessionMethod
  readonly args: readonly unknown[]
}

export type ExternalSessionReply =
  | { readonly id: number; readonly value: unknown }
  | { readonly id: number; readonly error: string }

const providers = {
  antigravity: AntigravitySessionProvider,
  claude: ClaudeSessionProvider,
  codex: CodexSessionProvider,
  cursor: CursorSessionProvider
}
const group = workerData as ExternalSessionGroupKey
const provider: ExternalSessionProvider = new providers[group]()
const port = parentPort!
port.on('message', async ({ id, method, args }: ExternalSessionRequest) => {
  try {
    const call = provider[method]
    const value: unknown = call ? await Reflect.apply(call, provider, args) : new Set()
    port.postMessage({ id, value } satisfies ExternalSessionReply)
  } catch (error) {
    port.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error)
    } satisfies ExternalSessionReply)
  }
})
