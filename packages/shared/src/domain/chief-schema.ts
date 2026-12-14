import { z } from 'zod'
import { MessageBodyInputSchema, validateMessageBody } from './message-schema.js'
import { ThreadStatusSchema } from './thread-schema.js'

export const CHIEF_AGENT_ID = 'cowoo-chief'
export const CHIEF_THREAD_ID = 'cowoo-chief-main'

export const ChiefSessionSchema = z.object({
  agentId: z.literal(CHIEF_AGENT_ID),
  threadId: z.literal(CHIEF_THREAD_ID),
  status: ThreadStatusSchema,
  lastCompletedAt: z.number().int().optional()
})
export type ChiefSession = z.infer<typeof ChiefSessionSchema>

export const SendChiefMessageInputSchema =
  MessageBodyInputSchema.strict().superRefine(validateMessageBody)
export type SendChiefMessageInput = z.infer<typeof SendChiefMessageInputSchema>

export const ChiefReportSchema = z.object({
  id: z.string().min(1),
  requestMessageId: z.string().min(1),
  sourceThreadId: z.string().min(1),
  sourceMessageId: z.string().min(1)
})
export type ChiefReport = z.infer<typeof ChiefReportSchema>
