import { z } from 'zod'
import { MessageBodyInputSchema, validateMessageBody } from './message-schema.js'
import { ThreadStatusSchema } from './thread-schema.js'

export const WOO_AGENT_ID = 'cowoo-chief'
export const WOO_THREAD_ID = 'cowoo-chief-main'

export const WooSessionSchema = z.object({
  agentId: z.literal(WOO_AGENT_ID),
  threadId: z.literal(WOO_THREAD_ID),
  status: ThreadStatusSchema,
  lastCompletedAt: z.number().int().optional()
})
export type WooSession = z.infer<typeof WooSessionSchema>

export const SendWooMessageInputSchema =
  MessageBodyInputSchema.strict().superRefine(validateMessageBody)
export type SendWooMessageInput = z.infer<typeof SendWooMessageInputSchema>

export const WooReportSchema = z.object({
  id: z.string().min(1),
  requestMessageId: z.string().min(1),
  sourceThreadId: z.string().min(1),
  sourceMessageId: z.string().min(1)
})
export type WooReport = z.infer<typeof WooReportSchema>
