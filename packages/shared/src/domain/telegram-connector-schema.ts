import { z } from 'zod'

const id = z.string().min(1)
const timestamp = z.number().int().nonnegative()
const revision = z.number().int().positive()

export const TelegramIssueCodeSchema = z.enum([
  'invalid_request',
  'forbidden',
  'not_found',
  'invalid_token',
  'invalid_bot',
  'duplicate_bot',
  'role_occupied',
  'bot_mismatch',
  'bot_unavailable',
  'webhook_conflict',
  'polling_conflict',
  'rate_limited',
  'connection_failed',
  'not_paired',
  'owner_mismatch',
  'pairing_expired',
  'binding_expired',
  'already_bound',
  'binding_changed',
  'confirmation_required',
  'project_unavailable',
  'agent_unavailable',
  'bot_not_in_group',
  'group_unavailable',
  'topic_unavailable',
  'not_authorized',
  'approval_expired',
  'full_access_unavailable',
  'reply_rejected',
  'delivery_uncertain'
])
export const TelegramIssueSchema = z.object({
  code: TelegramIssueCodeSchema,
  message: z.string(),
  retryAt: timestamp.optional()
})
export type TelegramIssue = z.infer<typeof TelegramIssueSchema>

export const TelegramBotRoleSchema = z.enum(['woo', 'agent'])
export const TelegramBotStatusSchema = z.enum([
  'connecting',
  'connected',
  'reconnecting',
  'disabled',
  'invalid_token',
  'webhook_conflict',
  'rate_limited',
  'error'
])
export const TelegramBotSummarySchema = z.object({
  id,
  telegramBotId: id,
  role: TelegramBotRoleSchema,
  agentId: id.nullable(),
  defaultProjectId: id.nullable(),
  username: id,
  displayName: id,
  canJoinGroups: z.boolean(),
  enabled: z.boolean(),
  privateChatEnabled: z.boolean(),
  status: TelegramBotStatusSchema,
  issue: TelegramIssueSchema.nullable()
})
export type TelegramBotSummary = z.infer<typeof TelegramBotSummarySchema>

export const TelegramPersonSchema = z.object({
  userId: id,
  username: id.nullable(),
  displayName: id
})
export type TelegramPerson = z.infer<typeof TelegramPersonSchema>

export const TelegramPairingSchema = z.object({
  id,
  botId: id,
  status: z.enum([
    'waiting_for_start',
    'awaiting_confirmation',
    'confirmed',
    'cancelled',
    'expired'
  ]),
  candidate: TelegramPersonSchema.nullable(),
  expiresAt: timestamp
})
export type TelegramPairing = z.infer<typeof TelegramPairingSchema>

export const TelegramPositionSchema = z.object({
  botId: id,
  botUsername: id,
  chatId: id,
  chatTitle: id.nullable(),
  chatType: z.enum(['private', 'group', 'supergroup']),
  messageId: id,
  messageThreadId: id.nullable(),
  topic: z.enum(['chat', 'general', 'topic']),
  topicTitle: id.nullable(),
  bindingId: id.nullable(),
  bindingRevision: revision.nullable(),
  url: z.url().nullable()
})
export type TelegramPosition = z.infer<typeof TelegramPositionSchema>

export const TelegramGroupBindingSchema = z.object({
  id,
  chatId: id,
  title: id,
  chatType: z.enum(['group', 'supergroup']),
  isForum: z.boolean(),
  projectId: id,
  revision,
  fallbackAgentId: id.nullable(),
  effectiveAgentId: id.nullable(),
  needsFallbackAgent: z.boolean(),
  bots: z.array(
    z.object({
      botId: id,
      enabled: z.boolean(),
      membership: z.enum(['member', 'not_member', 'cannot_send', 'unknown'])
    })
  ),
  issue: TelegramIssueSchema.nullable()
})
export type TelegramGroupBinding = z.infer<typeof TelegramGroupBindingSchema>

export const TelegramBindingRequestSchema = z.object({
  id,
  projectId: id,
  botId: id,
  status: z.enum(['waiting_for_group', 'bound', 'conflict', 'cancelled', 'expired', 'failed']),
  bindingId: id.nullable(),
  expiresAt: timestamp,
  issue: TelegramIssueSchema.nullable()
})
export type TelegramBindingRequest = z.infer<typeof TelegramBindingRequestSchema>

export const TelegramJoinRequestSchema = z.object({
  id,
  bindingId: id,
  requester: TelegramPersonSchema,
  source: TelegramPositionSchema,
  status: z.enum(['pending', 'approved', 'denied', 'revoked']),
  createdAt: timestamp
})
export type TelegramJoinRequest = z.infer<typeof TelegramJoinRequestSchema>

export const TelegramGroupGrantSchema = z.object({
  bindingId: id,
  user: TelegramPersonSchema,
  grantedAt: timestamp
})
export type TelegramGroupGrant = z.infer<typeof TelegramGroupGrantSchema>

export const TelegramFullAccessRequestSchema = z.object({
  id,
  requester: TelegramPersonSchema,
  source: TelegramPositionSchema,
  projectId: id,
  threadId: id.nullable(),
  agentId: id,
  agentName: id,
  task: id,
  status: z.enum(['pending', 'approved', 'denied', 'consumed', 'expired', 'invalidated']),
  createdAt: timestamp,
  expiresAt: timestamp,
  issue: TelegramIssueSchema.nullable()
})
export type TelegramFullAccessRequest = z.infer<typeof TelegramFullAccessRequestSchema>

export const TelegramDeliverySchema = z.object({
  id,
  threadId: id,
  requestMessageId: id,
  responseMessageId: id,
  source: TelegramPositionSchema,
  sendingBotId: id.nullable(),
  status: z.enum([
    'pending',
    'sending',
    'sent',
    'rate_limited',
    'failed',
    'uncertain',
    'cancelled'
  ]),
  sentParts: z.number().int().nonnegative(),
  totalParts: z.number().int().positive(),
  externalMessageIds: z.array(id),
  issue: TelegramIssueSchema.nullable(),
  updatedAt: timestamp
})
export type TelegramDelivery = z.infer<typeof TelegramDeliverySchema>

export const TelegramThreadLinkSchema = z.object({
  threadId: id,
  bindingId: id,
  url: z.url({ protocol: /^https$/, hostname: /^t\.me$/ }).nullable()
})
export type TelegramThreadLink = z.infer<typeof TelegramThreadLinkSchema>

export const TelegramConnectorOverviewSchema = z.object({
  provider: z.literal('telegram'),
  revision: z.number().int().nonnegative(),
  bots: z.array(TelegramBotSummarySchema),
  owner: TelegramPersonSchema.nullable(),
  pairing: TelegramPairingSchema.nullable(),
  bindings: z.array(TelegramGroupBindingSchema),
  threadLinks: z.array(TelegramThreadLinkSchema).default([]),
  bindingRequests: z.array(TelegramBindingRequestSchema),
  joinRequests: z.array(TelegramJoinRequestSchema),
  grants: z.array(TelegramGroupGrantSchema),
  fullAccessRequests: z.array(TelegramFullAccessRequestSchema)
})
export type TelegramConnectorOverview = z.infer<typeof TelegramConnectorOverviewSchema>

export const TelegramOverviewResponseSchema = z.object({
  overview: TelegramConnectorOverviewSchema
})
export const TelegramErrorResponseSchema = z.object({ error: TelegramIssueSchema })
export const TelegramStartPairingResponseSchema = TelegramOverviewResponseSchema.extend({
  pairingId: id,
  startUrl: z.url()
})
export const TelegramStartBindingResponseSchema = TelegramOverviewResponseSchema.extend({
  requestId: id,
  startGroupUrl: z.url(),
  bindCommand: id
})
export const TelegramDeliveriesResponseSchema = z.object({
  deliveries: z.array(TelegramDeliverySchema)
})

const botToken = z
  .string()
  .trim()
  .regex(/^\d+:[A-Za-z0-9_-]+$/)
  .max(256)
export const TelegramCreateBotInputSchema = z.discriminatedUnion('role', [
  z.strictObject({ role: z.literal('woo'), token: botToken }),
  z.strictObject({
    role: z.literal('agent'),
    agentId: id,
    token: botToken,
    defaultProjectId: id.nullable().optional()
  })
])
export const TelegramUpdateBotInputSchema = z.strictObject({
  token: botToken.optional(),
  enabled: z.boolean().optional(),
  privateChatEnabled: z.boolean().optional(),
  defaultProjectId: id.nullable().optional()
})
export const TelegramStartPairingInputSchema = z.strictObject({ botId: id })
export const TelegramStartBindingInputSchema = z.strictObject({
  botId: id,
  projectId: id,
  fallbackAgentId: id.nullable().optional()
})
export const TelegramUpdateBindingInputSchema = z.strictObject({
  expectedRevision: revision,
  projectId: id.optional(),
  confirmRebind: z.literal(true).optional(),
  fallbackAgentId: id.nullable().optional()
})
export const TelegramUpdateBindingBotInputSchema = z.strictObject({
  expectedRevision: revision,
  enabled: z.boolean()
})
export const TelegramDecisionInputSchema = z.strictObject({ decision: z.enum(['approve', 'deny']) })
