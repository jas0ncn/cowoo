import { z } from 'zod'

export const PrivateCoordinationStateSchema = z.enum([
  'active',
  'cancelled',
  'superseded',
  'closed'
])
export type PrivateCoordinationState = z.infer<typeof PrivateCoordinationStateSchema>

export const PrivateExchangeStateSchema = z.enum([
  'queued',
  'dispatched',
  'answered',
  'cancelled',
  'failed'
])
export type PrivateExchangeState = z.infer<typeof PrivateExchangeStateSchema>

// Local publication and delivery to Chief are tracked separately; neither means "synced to a group".
export const PrivateInquiryRecordEntrySchema = z.object({
  messageId: z.string().min(1),
  exchangeId: z.string().min(1),
  projectId: z.string().min(1),
  senderAgentId: z.string().min(1),
  recipientAgentId: z.string().min(1),
  senderName: z.string(),
  recipientName: z.string(),
  content: z.string(),
  sourceThreadIds: z.array(z.string().min(1)),
  scope: z.literal('chief_only'),
  reason: z.string().optional(),
  exchangeState: PrivateExchangeStateSchema,
  // True when a reply arrived after cancellation and was not delivered to Chief.
  late: z.boolean(),
  createdAt: z.number().int()
})
export type PrivateInquiryRecordEntry = z.infer<typeof PrivateInquiryRecordEntrySchema>

export const PrivateInquiryRecordSchema = z.object({
  coordinationId: z.string().min(1),
  state: PrivateCoordinationStateSchema,
  entries: z.array(PrivateInquiryRecordEntrySchema)
})
export type PrivateInquiryRecord = z.infer<typeof PrivateInquiryRecordSchema>

export const PrivateInquirySummarySchema = z.object({
  coordinationId: z.string().min(1),
  state: PrivateCoordinationStateSchema,
  requestMessageId: z.string().nullable(),
  exchangeCount: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type PrivateInquirySummary = z.infer<typeof PrivateInquirySummarySchema>
