import { randomUUID } from 'node:crypto'
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { AsyncEventChannel } from '../async-event-channel.js'
import type { SteerTurnResult } from '../engine-adapter-contract.js'

export class ClaudeUserStream {
  readonly messages = new AsyncEventChannel<SDKUserMessage>()
  private readonly initialId = randomUUID()
  private readonly pending = new Map<string, (result: SteerTurnResult) => void>()
  private supportsSteering = false
  private closed = false

  private completionTimeout?: ReturnType<typeof setTimeout>

  constructor(
    initial: SDKUserMessage,
    private readonly onCompletionTimeout: () => void
  ) {
    this.messages.push({ ...initial, uuid: this.initialId })
  }

  get canSteer(): boolean {
    return this.supportsSteering && !this.closed
  }

  get hasPendingSteer(): boolean {
    return this.pending.size > 0
  }

  steer(message: SDKUserMessage): Promise<SteerTurnResult> {
    if (!this.canSteer) return Promise.resolve('rejected')
    const uuid = randomUUID()
    const receipt = Promise.withResolvers<SteerTurnResult>()
    const timeout = setTimeout(() => receipt.resolve('uncertain'), 10_000)
    this.pending.set(uuid, (result) => {
      clearTimeout(timeout)
      receipt.resolve(result)
    })
    this.messages.push({ ...message, uuid, priority: 'now' })
    return receipt.promise
  }

  matchingPromptIds(message: Record<string, unknown>): string[] | undefined {
    const ids = Array.isArray(message['user_message_uuids']) ? message['user_message_uuids'] : []
    const id = message['user_message_uuid']
    const reported = [...ids, id].filter(
      (uuid): uuid is string => typeof uuid === 'string' && uuid.length > 0
    )
    if (
      reported.length &&
      !reported.some((uuid) => uuid === this.initialId || this.pending.has(uuid))
    )
      return undefined
    return reported
  }

  observe(message: Record<string, unknown>): 'ignore' | 'forward' | 'complete' {
    const reported = this.matchingPromptIds(message)
    if (!reported) return 'ignore'
    if (reported.includes(this.initialId)) this.supportsSteering = true

    if (message['type'] === 'command_lifecycle' && typeof message['command_uuid'] === 'string') {
      this.pending.get(message['command_uuid'])?.('accepted')
    }
    if (
      message['type'] === 'user' &&
      message['isReplay'] === true &&
      typeof message['uuid'] === 'string'
    ) {
      this.pending.get(message['uuid'])?.('accepted')
    }
    for (const uuid of reported) {
      this.pending.get(uuid)?.('accepted')
      if (message['type'] === 'result') this.pending.delete(uuid)
    }
    if (message['type'] !== 'result') return 'forward'
    // An earlier prompt may finish while its steer is still queued in Claude.
    if (this.hasPendingSteer) {
      this.completionTimeout ??= setTimeout(this.onCompletionTimeout, 30 * 60_000).unref()
      return 'ignore'
    }
    this.close()
    return 'complete'
  }

  close(): void {
    this.closed = true
    clearTimeout(this.completionTimeout)
    this.messages.close()
    for (const resolve of this.pending.values()) resolve('uncertain')
  }
}
