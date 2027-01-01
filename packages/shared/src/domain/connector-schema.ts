import { z } from 'zod'
import { TelegramPositionSchema } from './telegram-connector-schema.js'

export const ConnectorProviderIdSchema = z.enum(['feishu', 'weixin', 'telegram'])
export type ConnectorProviderId = z.infer<typeof ConnectorProviderIdSchema>

export const ConnectorRegionSchema = z.enum(['feishu', 'lark'])
export type ConnectorRegion = z.infer<typeof ConnectorRegionSchema>

export const ConnectorBotScopeSchema = z.enum(['global', 'agent'])
export type ConnectorBotScope = z.infer<typeof ConnectorBotScopeSchema>

export const ConnectorBotStatusSchema = z.enum([
  'disconnected',
  'connecting',
  'connected',
  'waiting_for_events',
  'error'
])
export type ConnectorBotStatus = z.infer<typeof ConnectorBotStatusSchema>

export const ConnectorChannelScopeSchema = z.enum(['project', 'thread'])
export type ConnectorChannelScope = z.infer<typeof ConnectorChannelScopeSchema>

export const ConnectorChannelStatusSchema = z.enum(['active', 'paused'])
export type ConnectorChannelStatus = z.infer<typeof ConnectorChannelStatusSchema>

export const ConnectorAllowlistEntrySchema = z.object({
  id: z.string().min(1),
  idType: z.enum(['union_id', 'open_id']),
  displayName: z.string().max(120).optional(),
  source: z.enum(['qr_scan', 'pairing_code', 'manual']),
  verifiedWooAppId: z.string().min(1).optional(),
  addedAt: z.number().int()
})
export type ConnectorAllowlistEntry = z.infer<typeof ConnectorAllowlistEntrySchema>

export function isVerifiedWooBotAccount(entry: ConnectorAllowlistEntry, appId: string): boolean {
  return entry.source !== 'manual' && entry.verifiedWooAppId === appId
}

export const NativeGroupAccessPolicySchema = z.enum(['owner_only', 'approve_per_request'])
export type NativeGroupAccessPolicy = z.infer<typeof NativeGroupAccessPolicySchema>

export const ConnectorProviderSettingsSchema = z.object({
  autoReplyForwardedMessages: z.boolean().default(true),
  mentionFreeGroupReplies: z.boolean().default(false),
  nativeGroupAccessPolicy: NativeGroupAccessPolicySchema.default('owner_only')
})
export type ConnectorProviderSettings = z.infer<typeof ConnectorProviderSettingsSchema>

// Strictly sanitized DTO: NEVER carries plaintext appSecret or ciphertext.
export const ConnectorBotSummarySchema = z.object({
  id: z.string().min(1),
  provider: ConnectorProviderIdSchema,
  scope: ConnectorBotScopeSchema,
  agentId: z.string().nullable(),
  defaultProjectId: z.string().nullable(),
  externalAppId: z.string().min(1),
  botName: z.string(),
  botOpenId: z.string().nullable().default(null),
  domain: ConnectorRegionSchema,
  hasSecret: z.boolean(),
  secretHint: z.string(),
  status: ConnectorBotStatusSchema,
  enabled: z.boolean(),
  lastError: z.string().nullable(),
  missingRequiredScopes: z.array(z.string()),
  missingOptionalScopes: z.array(z.string()),
  groupHistoryGranted: z.boolean().default(false),
  groupHistoryBatchImportJson: z.string().nullable().default(null),
  batchImportJson: z.string().nullable(),
  openPlatformUrl: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type ConnectorBotSummary = z.infer<typeof ConnectorBotSummarySchema>

export const ConnectorBindingWarningSchema = z.object({
  code: z.enum(['bot_limit_reached', 'bots_skipped', 'permission_missing', 'sync_error']),
  message: z.string(),
  skippedAgentNames: z.array(z.string()).optional()
})
export type ConnectorBindingWarning = z.infer<typeof ConnectorBindingWarningSchema>

export const ConnectorChannelBindingSchema = z.object({
  id: z.string().min(1),
  provider: ConnectorProviderIdSchema,
  scope: ConnectorChannelScopeSchema,
  projectId: z.string().min(1),
  threadId: z.string().nullable(),
  externalChatId: z.string().min(1),
  chatMode: z.enum(['thread', 'chat']),
  groupName: z.string().min(1),
  creatingBotId: z.string().min(1),
  status: ConnectorChannelStatusSchema,
  warning: ConnectorBindingWarningSchema.nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type ConnectorChannelBinding = z.infer<typeof ConnectorChannelBindingSchema>

export const NativeGroupGrantScopeSchema = z.enum(['user_24h', 'group'])
export type NativeGroupGrantScope = z.infer<typeof NativeGroupGrantScopeSchema>

export const NativeGroupGrantSchema = z.object({
  id: z.string().min(1),
  provider: ConnectorProviderIdSchema,
  externalChatId: z.string().min(1),
  chatName: z.string(),
  scope: NativeGroupGrantScopeSchema,
  subjectId: z.string().nullable(),
  subjectIdType: z.enum(['union_id', 'open_id']).nullable(),
  subjectDisplayName: z.string().nullable(),
  grantedAt: z.number().int(),
  expiresAt: z.number().int().nullable()
})
export type NativeGroupGrant = z.infer<typeof NativeGroupGrantSchema>

export const NativeGroupAccessRequestSchema = z.object({
  id: z.string().min(1),
  provider: ConnectorProviderIdSchema,
  botId: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string(),
  externalChatId: z.string().min(1),
  chatName: z.string(),
  externalThreadKey: z.string().min(1),
  senderId: z.string().min(1),
  senderIdType: z.enum(['union_id', 'open_id']),
  senderDisplayName: z.string(),
  messagePreview: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int()
})
export type NativeGroupAccessRequest = z.infer<typeof NativeGroupAccessRequestSchema>

export const NativeGroupApprovalDecisionSchema = z.enum(['allow_once', 'allow_session', 'deny'])
export type NativeGroupApprovalDecision = z.infer<typeof NativeGroupApprovalDecisionSchema>

export const NativeGroupToolApprovalSchema = z.object({
  requestId: z.string().min(1),
  provider: ConnectorProviderIdSchema,
  botId: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string(),
  externalChatId: z.string().min(1),
  chatName: z.string(),
  senderDisplayName: z.string(),
  title: z.string(),
  action: z.string(),
  detail: z.unknown().optional(),
  availableDecisions: z.array(NativeGroupApprovalDecisionSchema).optional(),
  createdAt: z.number().int()
})
export type NativeGroupToolApproval = z.infer<typeof NativeGroupToolApprovalSchema>

export const NativeGroupAccessDecisionSchema = z.enum([
  'allow_once',
  'allow_24h',
  'allow_group',
  'deny'
])
export type NativeGroupAccessDecision = z.infer<typeof NativeGroupAccessDecisionSchema>

export const ConnectorProviderOverviewSchema = z.object({
  provider: ConnectorProviderIdSchema,
  enabled: z.boolean(),
  allowlist: z.array(ConnectorAllowlistEntrySchema),
  settings: ConnectorProviderSettingsSchema,
  defaultBot: ConnectorBotSummarySchema.nullable(),
  agentBots: z.array(ConnectorBotSummarySchema),
  bindings: z.array(ConnectorChannelBindingSchema),
  topicLinkedThreadIds: z.array(z.string().min(1)).default([]),
  nativeGroupGrants: z.array(NativeGroupGrantSchema).default([]),
  nativeGroupAccessRequests: z.array(NativeGroupAccessRequestSchema).default([]),
  nativeGroupToolApprovals: z.array(NativeGroupToolApprovalSchema).default([])
})
export type ConnectorProviderOverview = z.infer<typeof ConnectorProviderOverviewSchema>

export const ConnectorAuthSessionStatusSchema = z.enum([
  'initializing',
  'waiting_for_scan',
  'verifying',
  'completed',
  'cancelled',
  'expired',
  'error'
])
export type ConnectorAuthSessionStatus = z.infer<typeof ConnectorAuthSessionStatusSchema>

export const ConnectorAuthSessionSchema = z.object({
  sessionId: z.string().min(1),
  provider: ConnectorProviderIdSchema,
  scope: ConnectorBotScopeSchema,
  agentId: z.string().nullable(),
  defaultProjectId: z.string().nullable(),
  existingAppId: z.string().nullable(),
  status: ConnectorAuthSessionStatusSchema,
  qrUrl: z.string().nullable(),
  expiresAt: z.number().int().nullable(),
  bot: ConnectorBotSummarySchema.nullable(),
  errorMessage: z.string().nullable()
})
export type ConnectorAuthSession = z.infer<typeof ConnectorAuthSessionSchema>

export const ConnectorPairingSessionSchema = z.object({
  provider: ConnectorProviderIdSchema,
  code: z.string().regex(/^\d{6}$/),
  expiresAt: z.number().int()
})
export type ConnectorPairingSession = z.infer<typeof ConnectorPairingSessionSchema>

export const WooDirectOwnerSchema = z.object({
  botId: z.string().min(1),
  appId: z.string().min(1),
  idType: z.enum(['open_id', 'union_id']),
  id: z.string().min(1)
})
export type WooDirectOwner = z.infer<typeof WooDirectOwnerSchema>

export function sameWooDirectOwner(left: WooDirectOwner, right: WooDirectOwner): boolean {
  return (
    left.botId === right.botId &&
    left.appId === right.appId &&
    left.idType === right.idType &&
    left.id === right.id
  )
}

export const MessageOriginSchema = z.object({
  provider: ConnectorProviderIdSchema,
  externalMessageId: z.string().min(1).optional(),
  externalChatId: z.string().min(1).optional(),
  senderTrustTier: z.enum(['owner', 'collaborator']).optional(),
  collaboratorKey: z.string().length(64).optional(),
  senderDisplayName: z.string().max(120).optional(),
  nativeGroupBotId: z.string().min(1).optional(),
  wooDirectOwner: WooDirectOwnerSchema.optional(),
  telegram: TelegramPositionSchema.optional()
})
export type MessageOrigin = z.infer<typeof MessageOriginSchema>
