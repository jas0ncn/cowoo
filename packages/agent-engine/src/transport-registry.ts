import type { TransportKind } from '@cowoo/shared'
import { AcpEngineAdapter } from './acp/acp-engine-adapter.js'
import { ClaudeSdkAdapter } from './claude-code/claude-sdk-adapter.js'
import { CodexAppServerAdapter } from './codex/codex-app-server-adapter.js'
import type { AgentEngineAdapter, EngineNodeExecutableResolver } from './engine-adapter-contract.js'
import type { EngineLogWriter } from './engine-turn-diagnostics.js'
import { PiRpcAdapter } from './pi-rpc/pi-rpc-adapter.js'

export function createEngineAdapters(
  options: {
    readonly log?: EngineLogWriter
    readonly onClaudeRateLimits?: (payload: Record<string, unknown>) => void
    readonly onCodexRateLimits?: (payload: unknown) => void
    readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  } = {}
): Record<TransportKind, AgentEngineAdapter> {
  return {
    'claude-sdk': new ClaudeSdkAdapter(options.log, options.onClaudeRateLimits),
    'codex-app-server': new CodexAppServerAdapter(options.log, options.onCodexRateLimits),
    acp: new AcpEngineAdapter(options.log, options.resolveNodeExecutable),
    'pi-rpc': new PiRpcAdapter(options.log)
  }
}
