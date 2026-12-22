import { z } from 'zod'

export const QuotaSupportedEngineSchema = z.enum([
  'claude',
  'codex',
  'antigravity',
  'cursor',
  'trae'
])
export type QuotaSupportedEngine = z.infer<typeof QuotaSupportedEngineSchema>

export const QUOTA_SUPPORTED_ENGINES: readonly QuotaSupportedEngine[] =
  QuotaSupportedEngineSchema.options

export function isQuotaSupportedEngine(engine: string): engine is QuotaSupportedEngine {
  return (QUOTA_SUPPORTED_ENGINES as readonly string[]).includes(engine)
}

export const EngineQuotaWindowSchema = z.object({
  usedPercent: z.number().min(0).max(100),
  windowMinutes: z.number().int().nonnegative(),
  resetsAt: z.number().int().nullable()
})
export type EngineQuotaWindow = z.infer<typeof EngineQuotaWindowSchema>

export const EngineQuotaBucketSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  group: z.string().nullable().default(null),
  usedPercent: z.number().min(0).max(100),
  windowMinutes: z.number().int().nonnegative(),
  resetsAt: z.number().int().nullable()
})
export type EngineQuotaBucket = z.infer<typeof EngineQuotaBucketSchema>

export const EngineQuotaStatusSchema = z.enum(['idle', 'fetching', 'ok', 'error', 'unavailable'])
export type EngineQuotaStatus = z.infer<typeof EngineQuotaStatusSchema>

export const EngineQuotaErrorCodeSchema = z.enum([
  'missing_credentials',
  'token_expired',
  'rate_limited',
  'cli_unavailable',
  'unsupported_cli_version',
  'network',
  'unknown'
])
export type EngineQuotaErrorCode = z.infer<typeof EngineQuotaErrorCodeSchema>

export const EngineQuotaSnapshotSchema = z.object({
  engine: QuotaSupportedEngineSchema,
  status: EngineQuotaStatusSchema,
  session: EngineQuotaWindowSchema.nullable().default(null),
  weekly: EngineQuotaWindowSchema.nullable().default(null),
  buckets: z.array(EngineQuotaBucketSchema).default([]),
  accountLabel: z.string().nullable().default(null),
  planLabel: z.string().nullable().default(null),
  errorCode: EngineQuotaErrorCodeSchema.nullable().default(null),
  errorMessage: z.string().nullable().default(null),
  updatedAt: z.number().int().nullable().default(null),
  retryAt: z.number().int().nullable().default(null)
})
export type EngineQuotaSnapshot = z.infer<typeof EngineQuotaSnapshotSchema>

export const EngineQuotaRefreshInputSchema = z.object({
  engine: QuotaSupportedEngineSchema.optional()
})
export type EngineQuotaRefreshInput = z.infer<typeof EngineQuotaRefreshInputSchema>
