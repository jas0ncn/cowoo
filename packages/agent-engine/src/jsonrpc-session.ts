import type { EngineSession } from './engine-adapter-contract.js'
import { JsonRpcStdioClient, type JsonRpcStdioHandlers } from './jsonrpc-stdio-client.js'

export class JsonRpcSession {
  readonly client: JsonRpcStdioClient
  handlers?: JsonRpcStdioHandlers
  model?: string
  steeringSupported = false

  constructor(
    session: EngineSession | undefined,
    command: string,
    args: readonly string[],
    options: ConstructorParameters<typeof JsonRpcStdioClient>[2]
  ) {
    this.client = new JsonRpcStdioClient(command, args, options, {
      onSpawn: () => this.handlers?.onSpawn?.(),
      onStderr: (line) => this.handlers?.onStderr?.(line),
      onNotification: (method, params) => this.handlers?.onNotification?.(method, params),
      onRequest: async (method, params) =>
        this.handlers?.onRequest?.(method, params) ??
        (method === 'session/request_permission' ? { outcome: { outcome: 'cancelled' } } : {}),
      onExit: (error) => {
        session?.invalidate()
        this.handlers?.onExit?.(error)
      }
    })
    if (session) session.resource = this
  }

  close() {
    return this.client.closeAndWait()
  }
}
