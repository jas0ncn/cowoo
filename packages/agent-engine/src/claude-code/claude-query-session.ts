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

export function privateInferenceOptions(): Partial<Options> {
  return {
    settingSources: ['user'],
    settings: { disableAllHooks: true },
    tools: [],
    strictMcpConfig: true,
    persistSession: false
  }
}

export class ClaudeQuerySession {
  readonly controller = new AbortController()
  private readonly messages = new AsyncEventChannel<SDKUserMessage>()
  private sdk?: Query
  private current?: {
    options: Options
    output: AsyncEventChannel<SDKMessage>
    stream: ClaudeUserStream
  }
  private failure?: Error

  constructor(
    private readonly lease: EngineSession,
    readonly executable: string
  ) {}

  async *run(start: typeof query, options: Options, stream: ClaudeUserStream) {
    if (this.failure) throw this.failure
    const output = new AsyncEventChannel<SDKMessage>()
    this.current = { options, output, stream }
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
      // Claude may identify the user prompt only on the first frame of a stream.
      let streamOutput: AsyncEventChannel<SDKMessage> | null | undefined
      for await (const message of sdk) {
        const current = this.current
        if (message.type === 'stream_event' && message.parent_tool_use_id == null) {
          if (message.event.type === 'message_start') {
            streamOutput = current?.stream.matchingPromptIds(message) ? current.output : null
          }
          const stale = streamOutput !== undefined && streamOutput !== current?.output
          if (message.event.type === 'message_stop') streamOutput = undefined
          if (stale) continue
        }
        current?.output.push(message)
      }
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
