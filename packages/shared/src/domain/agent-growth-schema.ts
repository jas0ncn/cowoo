import { z } from 'zod'
import { EngineKindSchema } from './agent-schema.js'
import { TokenUsageSchema } from './message-schema.js'

export const AgentSkillSlugSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z0-9][a-z0-9_-]{0,63}$/,
    'Skill slug must start with a lowercase letter or digit and contain only lowercase letters, digits, hyphens, or underscores'
  )
export type AgentSkillSlug = z.infer<typeof AgentSkillSlugSchema>

export const AgentSkillTriggersSchema = z.object({
  keywords: z.array(z.string().trim().min(1)).optional(),
  paths: z.array(z.string().trim().min(1)).optional()
})
export type AgentSkillTriggers = z.infer<typeof AgentSkillTriggersSchema>

export const AgentSkillSummarySchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  triggers: AgentSkillTriggersSchema.optional(),
  useCount: z.number().int().nonnegative().optional(),
  updatedAt: z.number().int().optional()
})
export type AgentSkillSummary = z.infer<typeof AgentSkillSummarySchema>

export const AgentSkillDocumentSchema = AgentSkillSummarySchema.extend({
  content: z.string()
})
export type AgentSkillDocument = z.infer<typeof AgentSkillDocumentSchema>

export const UpsertAgentSkillInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  triggers: AgentSkillTriggersSchema.optional(),
  content: z
    .string()
    .min(1)
    .max(512 * 1024)
})
export type UpsertAgentSkillInput = z.infer<typeof UpsertAgentSkillInputSchema>

export const PromoteAgentSkillInputSchema = z.object({
  target: z.enum(['project', 'global']),
  repoName: z.string().trim().min(1).optional()
})
export type PromoteAgentSkillInput = z.infer<typeof PromoteAgentSkillInputSchema>

export const ProjectDomainMapFreshnessSchema = z.object({
  totalPaths: z.number().int().nonnegative(),
  missingPaths: z.array(z.string()),
  staleRatio: z.number().min(0).max(1),
  checkedAt: z.number().int(),
  isStale: z.boolean().optional()
})
export type ProjectDomainMapFreshness = z.infer<typeof ProjectDomainMapFreshnessSchema>

export const ProjectDomainMapResponseSchema = z.object({
  projectId: z.string().min(1),
  content: z.string(),
  updatedAt: z.number().int().nullable(),
  freshness: ProjectDomainMapFreshnessSchema.nullable()
})
export type ProjectDomainMapResponse = z.infer<typeof ProjectDomainMapResponseSchema>

export const UpdateProjectDomainMapInputSchema = z.object({
  content: z.string().max(512 * 1024)
})
export type UpdateProjectDomainMapInput = z.infer<typeof UpdateProjectDomainMapInputSchema>

export const AgentAssetKindSchema = z.enum([
  'identity',
  'domain_map',
  'memory_index',
  'memory_topic',
  'skill'
])
export type AgentAssetKind = z.infer<typeof AgentAssetKindSchema>

export const AgentAssetOperationSchema = z.enum(['create', 'update', 'delete'])
export type AgentAssetOperation = z.infer<typeof AgentAssetOperationSchema>

export const AgentAssetRevisionSchema = z.object({
  id: z.string().min(1),
  growthEventId: z.string().min(1),
  projectId: z.string().min(1).nullable(),
  agentId: z.string().min(1),
  assetKind: AgentAssetKindSchema,
  assetKey: z.string().min(1),
  operation: AgentAssetOperationSchema,
  beforeContent: z.string().nullable(),
  afterContent: z.string().nullable(),
  beforeScopeSummary: z.string().nullable().optional(),
  afterScopeSummary: z.string().nullable().optional(),
  revertedAt: z.number().int().nullable(),
  createdAt: z.number().int()
})
export type AgentAssetRevision = z.infer<typeof AgentAssetRevisionSchema>

export const AgentGrowthEventKindSchema = z.enum([
  'distilled',
  'hot_path_update',
  'memory_gc',
  'freshness_stale',
  'reverted'
])
export type AgentGrowthEventKind = z.infer<typeof AgentGrowthEventKindSchema>

export const AgentGrowthTriggerSourceSchema = z.enum([
  'diff_correction',
  'chat_correction',
  'thread_archive',
  'manual',
  'mcp',
  'freshness_check',
  'memory_cap'
])
export type AgentGrowthTriggerSource = z.infer<typeof AgentGrowthTriggerSourceSchema>

export const AgentGrowthEventSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1).nullable(),
  agentId: z.string().min(1),
  threadId: z.string().min(1).nullable(),
  kind: AgentGrowthEventKindSchema,
  triggerSource: AgentGrowthTriggerSourceSchema,
  title: z.string(),
  summary: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  readAt: z.number().int().nullable(),
  revertedAt: z.number().int().nullable(),
  createdAt: z.number().int()
})
export type AgentGrowthEvent = z.infer<typeof AgentGrowthEventSchema>

export const LocalSkillScopeSchema = z.enum(['agent', 'workspace', 'user'])
export type LocalSkillScope = z.infer<typeof LocalSkillScopeSchema>

export const LocalSkillUsageSchema = z.object({
  skillKey: z.string().min(1),
  skillName: z.string().min(1),
  skillScope: LocalSkillScopeSchema,
  ownerAgentId: z.string().min(1).nullable(),
  useCount: z.number().int().nonnegative(),
  lastUsedAt: z.number().int().nullable(),
  lastUsedByAgentId: z.string().min(1).nullable(),
  lastThreadId: z.string().min(1).nullable(),
  createdAt: z.number().int()
})
export type LocalSkillUsage = z.infer<typeof LocalSkillUsageSchema>

export const SystemAgentSessionStatusSchema = z.enum(['running', 'done', 'error', 'cancelled'])
export type SystemAgentSessionStatus = z.infer<typeof SystemAgentSessionStatusSchema>

export const SystemAgentSessionSchema = z.object({
  id: z.string().min(1),
  purpose: z.string().min(1),
  triggerSource: AgentGrowthTriggerSourceSchema,
  projectId: z.string().min(1).nullable(),
  agentId: z.string().min(1),
  threadId: z.string().min(1).nullable(),
  engine: EngineKindSchema,
  model: z.string().nullable(),
  nativeSessionId: z.string().nullable(),
  status: SystemAgentSessionStatusSchema,
  usage: TokenUsageSchema.nullable(),
  startedAt: z.number().int(),
  completedAt: z.number().int().nullable(),
  durationMs: z.number().int().nonnegative().nullable(),
  errorMessage: z.string().nullable(),
  growthEventId: z.string().min(1).nullable()
})
export type SystemAgentSession = z.infer<typeof SystemAgentSessionSchema>

export const DistillationEngineModeSchema = z.enum(['agent_default', 'auto_lightweight', 'custom'])
export type DistillationEngineMode = z.infer<typeof DistillationEngineModeSchema>

export const GrowthSettingsSchema = z.object({
  autoDistillEnabled: z.boolean().default(true),
  idleWindowMinutes: z.number().int().min(1).max(240).default(15),
  engineMode: DistillationEngineModeSchema.default('agent_default'),
  customEngine: EngineKindSchema.nullable().default(null),
  customModel: z.string().trim().min(1).nullable().default(null)
})
export type GrowthSettings = z.infer<typeof GrowthSettingsSchema>

export const UpdateGrowthSettingsInputSchema = z.object({
  autoDistillEnabled: z.boolean().optional(),
  idleWindowMinutes: z.number().int().min(1).max(240).optional(),
  engineMode: DistillationEngineModeSchema.optional(),
  customEngine: EngineKindSchema.nullable().optional(),
  customModel: z.string().trim().min(1).nullable().optional()
})
export type UpdateGrowthSettingsInput = z.infer<typeof UpdateGrowthSettingsInputSchema>

export function createDefaultGrowthSettings(): GrowthSettings {
  return GrowthSettingsSchema.parse({})
}

export const DistillThreadInputSchema = z.object({
  agentId: z.string().trim().min(1).optional(),
  focus: z.string().trim().min(1).max(2000).optional()
})
export type DistillThreadInput = z.infer<typeof DistillThreadInputSchema>

export const DistillationRunResultSchema = z.object({
  threadId: z.string().min(1),
  agentId: z.string().min(1),
  status: z.enum(['distilled', 'no_change', 'skipped', 'error', 'cancelled']),
  session: SystemAgentSessionSchema.optional(),
  event: AgentGrowthEventSchema.nullable().optional(),
  errorMessage: z.string().optional()
})
export type DistillationRunResult = z.infer<typeof DistillationRunResultSchema>

export const DistillThreadResultSchema = z.object({
  results: z.array(DistillationRunResultSchema)
})
export type DistillThreadResult = z.infer<typeof DistillThreadResultSchema>

export const RevertGrowthEventConflictSchema = z.object({
  revisionId: z.string().min(1),
  assetKind: AgentAssetKindSchema,
  assetKey: z.string().min(1),
  expectedContent: z.string().nullable(),
  currentContent: z.string().nullable()
})
export type RevertGrowthEventConflict = z.infer<typeof RevertGrowthEventConflictSchema>

export const RevertGrowthEventInputSchema = z.object({
  force: z.boolean().optional()
})
export type RevertGrowthEventInput = z.infer<typeof RevertGrowthEventInputSchema>

export const RevertGrowthEventResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('reverted'),
    event: AgentGrowthEventSchema,
    revertedRevisionIds: z.array(z.string().min(1))
  }),
  z.object({
    status: z.literal('conflict'),
    event: AgentGrowthEventSchema,
    conflicts: z.array(RevertGrowthEventConflictSchema).min(1)
  }),
  z.object({
    status: z.literal('already_reverted'),
    event: AgentGrowthEventSchema
  })
])
export type RevertGrowthEventResult = z.infer<typeof RevertGrowthEventResultSchema>
