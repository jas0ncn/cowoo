import { z } from 'zod'
import { ApprovalOptionSchema, AskUserQuestionSchema } from '../domain/interaction-schema.js'
import { ResumeFailureSchema, TokenUsageSchema } from '../domain/message-schema.js'

export const UnifiedAgentEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('turn_model'), model: z.string().min(1).nullable() }),
  z.object({
    type: z.literal('session_title'),
    title: z.string().min(1)
  }),
  z.object({
    type: z.literal('session_init'),
    nativeSessionId: z.string().min(1)
  }),
  z.object({
    type: z.literal('thinking_delta'),
    text: z.string()
  }),
  z.object({
    type: z.literal('message_delta'),
    itemId: z.string().optional(),
    text: z.string()
  }),
  z.object({
    type: z.literal('tool_start'),
    toolCallId: z.string().min(1),
    name: z.string().min(1),
    input: z.unknown().optional()
  }),
  z.object({
    type: z.literal('tool_update'),
    toolCallId: z.string().min(1),
    input: z.unknown()
  }),
  z.object({
    type: z.literal('tool_end'),
    toolCallId: z.string().min(1),
    status: z.enum(['ok', 'error']),
    output: z.string().optional()
  }),
  z.object({
    type: z.literal('permission_request'),
    requestId: z.string().min(1),
    action: z.string().min(1),
    title: z.string().optional(),
    detail: z.unknown(),
    options: z.array(ApprovalOptionSchema).optional()
  }),
  z.object({
    type: z.literal('ask_user_request'),
    requestId: z.string().min(1),
    questions: z.array(AskUserQuestionSchema).min(1)
  }),
  z.object({
    type: z.literal('turn_complete'),
    nativeTurnId: z.string().min(1).optional(),
    usage: TokenUsageSchema.optional()
  }),
  z.object({
    type: z.literal('error'),
    message: z.string(),
    recoverable: z.boolean().optional(),
    canFork: z.boolean().optional(),
    resumeFailure: ResumeFailureSchema.optional()
  })
])
export type UnifiedAgentEvent = z.infer<typeof UnifiedAgentEventSchema>
