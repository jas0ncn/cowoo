import { z } from 'zod'

export const ConnectorProviderIdSchema = z.enum(['feishu'])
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
  addedAt: z.number().int()
})
export type ConnectorAllowlistEntry = z.infer<typeof ConnectorAllowlistEntrySchema>

export const ConnectorProviderSettingsSchema = z.object({
  mentionFreeGroupReplies: z.boolean().default(false)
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

export const ConnectorProviderOverviewSchema = z.object({
  provider: ConnectorProviderIdSchema,
  enabled: z.boolean(),
  allowlist: z.array(ConnectorAllowlistEntrySchema),
  settings: ConnectorProviderSettingsSchema,
  defaultBot: ConnectorBotSummarySchema.nullable(),
  agentBots: z.array(ConnectorBotSummarySchema),
  bindings: z.array(ConnectorChannelBindingSchema),
  topicLinkedThreadIds: z.array(z.string().min(1)).default([])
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

export const MessageOriginSchema = z.object({
  provider: ConnectorProviderIdSchema,
  externalMessageId: z.string().min(1).optional(),
  externalChatId: z.string().min(1).optional()
})
export type MessageOrigin = z.infer<typeof MessageOriginSchema>
