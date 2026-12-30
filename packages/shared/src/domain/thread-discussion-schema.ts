import { z } from 'zod'

export const DiscussionStatusSchema = z.enum(['open', 'paused_guard', 'closed'])
export type DiscussionStatus = z.infer<typeof DiscussionStatusSchema>

export const DiscussionParticipantRoleSchema = z.enum(['initiator', 'member'])
export type DiscussionParticipantRole = z.infer<typeof DiscussionParticipantRoleSchema>

export const DiscussionParticipantSchema = z.object({
  agentId: z.string().min(1),
  joinedAt: z.number().int(),
  role: DiscussionParticipantRoleSchema
})
export type DiscussionParticipant = z.infer<typeof DiscussionParticipantSchema>

export const ThreadDiscussionSchema = z.object({
  id: z.string().min(1),
  threadId: z.string().min(1),
  topic: z.string().min(1),
  initiatorAgentId: z.string().min(1),
  status: DiscussionStatusSchema,
  participants: z.array(DiscussionParticipantSchema),
  anchorMessageId: z.string().nullable(),
  summaryMessageId: z.string().nullable(),
  closedByAgentId: z.string().nullable(),
  messageCount: z.number().int().nonnegative(),
  heartbeatCount: z.number().int().nonnegative(),
  waitingForHuman: z.boolean(),
  guardReason: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  closedAt: z.number().int().nullable()
})
export type ThreadDiscussion = z.infer<typeof ThreadDiscussionSchema>

export const DiscussionDeliveryStatusSchema = z.enum([
  'queued',
  'dispatched',
  'pending_confirm',
  'cancelled'
])
export type DiscussionDeliveryStatus = z.infer<typeof DiscussionDeliveryStatusSchema>

export const DiscussionMessageSchema = z.object({
  id: z.string().min(1),
  discussionId: z.string().min(1),
  threadId: z.string().min(1),
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  content: z.string().min(1),
  deliveryStatus: DiscussionDeliveryStatusSchema,
  createdAt: z.number().int(),
  dispatchedAt: z.number().int().nullable()
})
export type DiscussionMessage = z.infer<typeof DiscussionMessageSchema>

export const DiscussionNoticeSchema = z.object({
  kind: z.enum(['opened', 'closed']),
  discussionId: z.string().min(1),
  topic: z.string().min(1),
  agentId: z.string().min(1).nullable(),
  agentName: z.string().min(1).nullable()
})
export type DiscussionNotice = z.infer<typeof DiscussionNoticeSchema>

export const DiscussionPageSchema = z.object({
  earlierByAgent: z.record(z.string(), z.number().int().nonnegative()).optional(),
  messages: z.array(DiscussionMessageSchema),
  totalCount: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  nextBefore: z.string().optional()
})
export type DiscussionPage = z.infer<typeof DiscussionPageSchema>
