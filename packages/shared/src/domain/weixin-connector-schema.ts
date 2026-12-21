import { z } from 'zod'

export const WeixinConnectionStatusSchema = z.enum([
  'disconnected',
  'connecting',
  'connected',
  'reconnecting',
  'paused_reauth',
  'error'
])
export type WeixinConnectionStatus = z.infer<typeof WeixinConnectionStatusSchema>

export const WeixinQrSessionStatusSchema = z.enum([
  'initializing',
  'wait',
  'scaned',
  'scaned_but_redirect',
  'need_verifycode',
  'verify_code_blocked',
  'expired',
  'confirmed',
  'binded_redirect',
  'cancelled',
  'error'
])
export type WeixinQrSessionStatus = z.infer<typeof WeixinQrSessionStatusSchema>

export const WeixinActiveTargetSchema = z.object({
  projectId: z.string().min(1),
  projectName: z.string(),
  threadId: z.string().min(1),
  threadTitle: z.string(),
  isDirect: z.boolean(),
  agentId: z.string().nullable(),
  agentName: z.string().nullable()
})
export type WeixinActiveTarget = z.infer<typeof WeixinActiveTargetSchema>

// Strictly sanitized DTO: NEVER carries plaintext bot_token or ciphertext.
export const WeixinConnectorOverviewSchema = z.object({
  provider: z.literal('weixin'),
  status: WeixinConnectionStatusSchema,
  enabled: z.boolean(),
  ilinkBotId: z.string().nullable(),
  ownerUserId: z.string().nullable(),
  tokenHint: z.string(),
  pausedUntil: z.number().int().nullable(),
  contextWindowExpired: z.boolean(),
  consecutiveOutboundCount: z.number().int().nonnegative(),
  outboundQuotaLimit: z.number().int().positive(),
  defaultProjectId: z.string().nullable(),
  defaultAgentId: z.string().nullable(),
  activeTarget: WeixinActiveTargetSchema.nullable(),
  lastError: z.string().nullable(),
  updatedAt: z.number().int()
})
export type WeixinConnectorOverview = z.infer<typeof WeixinConnectorOverviewSchema>

export const WeixinQrSessionSchema = z.object({
  sessionId: z.string().min(1),
  status: WeixinQrSessionStatusSchema,
  qrContent: z.string().nullable(),
  verifyCodeError: z.string().nullable(),
  refreshCount: z.number().int().nonnegative(),
  maxRefreshes: z.number().int().positive(),
  expiresAt: z.number().int().nullable(),
  errorMessage: z.string().nullable()
})
export type WeixinQrSession = z.infer<typeof WeixinQrSessionSchema>
