import type { InteractionResponseInput, UnifiedAgentEvent } from '@cowoo/shared'
import { z } from 'zod'
import type { PiRecord, PiRpcClient } from './pi-rpc-client.js'

const DialogSchema = z.object({
  id: z.string().min(1),
  method: z.enum(['select', 'confirm', 'input']),
  title: z.string().min(1),
  message: z.string().optional(),
  options: z.array(z.string().min(1)).optional()
})

export function routePiDialog(
  event: PiRecord,
  rpc: PiRpcClient,
  register: (send: (response?: InteractionResponseInput) => Promise<void>) => string,
  approvalTitle?: string
): UnifiedAgentEvent | undefined {
  const parsed = DialogSchema.safeParse(event)
  if (!parsed.success) {
    if (event.method === 'editor' && typeof event.id === 'string') {
      void rpc
        .send({ type: 'extension_ui_response', id: event.id, cancelled: true })
        .catch(() => undefined)
    }
    return
  }

  const { id, method, title, message, options } = parsed.data
  if (method === 'confirm' && title === approvalTitle) {
    const tool = z
      .object({ name: z.string().min(1), input: z.unknown(), parent: z.string().optional() })
      .parse(JSON.parse(message ?? '{}'))
    const requestId = register((response) =>
      rpc.send({
        type: 'extension_ui_response',
        id,
        confirmed: response?.kind === 'approval' && response.decision === 'allow_once'
      })
    )

    return {
      type: 'permission_request',
      requestId,
      action: tool.name,
      title: tool.name,
      detail: tool.parent ? { parentToolCallId: tool.parent, input: tool.input } : tool.input,
      options: [
        { id: 'allow_once', kind: 'allow_once', label: 'Allow once' },
        { id: 'deny', kind: 'deny', label: 'Deny' }
      ]
    }
  }

  const choices = method === 'confirm' ? ['Yes', 'No'] : (options ?? [])
  const requestId = register((response) => {
    const value =
      response?.kind === 'ask_user' && !response.cancelled ? response.answers[id]?.[0] : undefined
    const result =
      value === undefined || (choices.length > 0 && !choices.includes(value))
        ? { cancelled: true }
        : method === 'confirm'
          ? { confirmed: value === 'Yes' }
          : { value }

    return rpc.send({ type: 'extension_ui_response', id, ...result })
  })

  return {
    type: 'ask_user_request',
    requestId,
    questions: [
      {
        id,
        header: title,
        question: message || title,
        options: choices.map((label) => ({ label })),
        multiSelect: false,
        allowOther: method === 'input',
        isSecret: false
      }
    ]
  }
}

const AssistantUpdateSchema = z.object({
  type: z.enum(['text_delta', 'thinking_delta']),
  contentIndex: z.number(),
  delta: z.string()
})
const AssistantMessageSchema = z.object({
  role: z.literal('assistant'),
  stopReason: z.string().optional(),
  content: z.array(z.looseObject({ type: z.string() }))
})

export class PiStreamEvents {
  private readonly streamed = new Map<number, string>()
  error?: string

  constructor(private readonly emit: (event: UnifiedAgentEvent) => void) {}

  observe(event: PiRecord): void {
    if (event.type === 'agent_start') this.error = undefined
    if (event.type === 'message_start') this.streamed.clear()

    if (event.type === 'message_update') {
      const parsed = AssistantUpdateSchema.safeParse(event.assistantMessageEvent)
      if (!parsed.success) return

      const { type, contentIndex, delta } = parsed.data
      this.streamed.set(contentIndex, (this.streamed.get(contentIndex) ?? '') + delta)
      this.emit({ type: type === 'text_delta' ? 'message_delta' : 'thinking_delta', text: delta })
    }

    if (event.type === 'message_end') {
      const parsed = AssistantMessageSchema.safeParse(event.message)
      if (!parsed.success) return

      const { content, stopReason } = parsed.data
      this.error =
        stopReason === 'error'
          ? 'Pi reported a model error. Check the selected model and Pi authentication.'
          : stopReason === 'aborted'
            ? 'Pi aborted the turn.'
            : undefined
      for (const [index, block] of content.entries()) {
        const text =
          block.type === 'text'
            ? block.text
            : block.type === 'thinking'
              ? block.thinking
              : undefined
        const prefix = this.streamed.get(index) ?? ''
        if (typeof text === 'string' && text.startsWith(prefix) && text.length > prefix.length) {
          this.emit({
            type: block.type === 'text' ? 'message_delta' : 'thinking_delta',
            text: text.slice(prefix.length)
          })
        }
      }
    }

    if (
      event.type === 'tool_execution_start' &&
      typeof event.toolCallId === 'string' &&
      typeof event.toolName === 'string'
    ) {
      this.emit({
        type: 'tool_start',
        toolCallId: event.toolCallId,
        name: event.toolName,
        input: event.args
      })
    }

    if (event.type === 'tool_execution_end' && typeof event.toolCallId === 'string') {
      const parsed = z
        .object({ content: z.array(z.looseObject({ type: z.string() })) })
        .safeParse(event.result)
      const output = parsed.success
        ? parsed.data.content
            .flatMap((block) => (typeof block.text === 'string' ? [block.text] : []))
            .join('\n')
        : undefined
      this.emit({
        type: 'tool_end',
        toolCallId: event.toolCallId,
        status: event.isError ? 'error' : 'ok',
        output
      })
    }
  }
}
