import { resolveCliExecutable } from '../resolve-cli-executable.js'
import type {
  Options,
  Query,
  SDKMessage,
  SDKUserMessage,
  query
} from '@anthropic-ai/claude-agent-sdk'
import { AsyncEventChannel } from '../async-event-channel.js'
import type { EngineSession } from '../engine-adapter-contract.js'
import type { ClaudeUserStream } from './claude-user-stream.js'

export async function resolveClaudeExecutable(overridePath?: string, env?: Record<string, string>) {
  const trimmed = overridePath?.trim()
  if (trimmed && process.platform !== 'win32') return trimmed
  const path = await resolveCliExecutable('claude', trimmed, env)
  if (!path) throw new Error('The configured Claude Code executable could not be resolved.')
  return path
}

export class ClaudeQuerySession {
  readonly controller = new AbortController()
  private readonly messages = new AsyncEventChannel<SDKUserMessage>()
  private sdk?: Query
  private current?: { options: Options; output: AsyncEventChannel<SDKMessage> }
  private failure?: Error

  constructor(
    private readonly lease: EngineSession,
    readonly executable: string
  ) {}

  async *run(start: typeof query, options: Options, stream: ClaudeUserStream) {
    if (this.failure) throw this.failure
    const output = new AsyncEventChannel<SDKMessage>()
    this.current = { options, output }
    try {
      if (!this.sdk) {
        this.sdk = start({
          prompt: this.messages,
          options: {
            ...options,
            stderr: (text) => this.current?.options.stderr?.(text),
            canUseTool: async (...args) =>
              this.current?.options.canUseTool?.(...args) ?? {
                behavior: 'deny' as const,
                message: 'No active turn.'
              }
          }
        })
        void this.read(this.sdk)
      }
      void this.forward(stream)
      yield* output
      if (this.failure) throw this.failure
    } finally {
      this.current = undefined
    }
  }

  private async forward(stream: ClaudeUserStream) {
    for await (const message of stream.messages) this.messages.push(message)
  }

  private async read(sdk: Query) {
    try {
      for await (const message of sdk) this.current?.output.push(message)
      this.failure = new Error('Claude exited before the turn completed.')
    } catch (error) {
      this.failure = error instanceof Error ? error : new Error(String(error))
    } finally {
      this.current?.output.close()
      this.lease.invalidate()
    }
  }

  close() {
    this.messages.close()
    this.controller.abort()
    this.sdk?.close()
  }
}
