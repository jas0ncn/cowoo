import { z } from 'zod'
import { TurnReasoningSchema } from './turn-reasoning-schema.js'

export const AgentScopeSchema = z.enum(['project', 'global', 'builtin'])
export type AgentScope = z.infer<typeof AgentScopeSchema>

export const BuiltinEngineKindSchema = z.enum([
  'claude',
  'codex',
  'antigravity',
  'pi',
  'opencode',
  'cursor',
  'deepseek_harness',
  'codebuddy',
  'trae',
  'acp_custom'
])
export const CustomEngineNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N} _.-]+$/u)
export const EngineKindSchema = z.union([
  BuiltinEngineKindSchema,
  z
    .templateLiteral(['custom:', z.string()])
    .refine(
      (id) =>
        CustomEngineNameSchema.safeParse(id.slice(7)).success && id.slice(7) === id.slice(7).trim()
    )
])
export type EngineKind = z.infer<typeof EngineKindSchema>

export const TransportKindSchema = z.enum(['claude-sdk', 'codex-app-server', 'acp', 'pi-rpc'])
export type TransportKind = z.infer<typeof TransportKindSchema>

export const ENGINE_DISPLAY_NAMES = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  pi: 'Pi',
  opencode: 'OpenCode',
  cursor: 'Cursor CLI',
  deepseek_harness: 'DeepSeek Harness',
  codebuddy: 'CodeBuddy Code',
  trae: 'TRAE CLI',
  acp_custom: 'Custom Agent'
} as const satisfies Record<z.infer<typeof BuiltinEngineKindSchema>, string>

export const ENGINE_PRESETS = {
  claude: { transport: 'claude-sdk', command: 'claude', args: [] },
  codex: { transport: 'codex-app-server', command: 'codex', args: [] },
  antigravity: { transport: 'acp', command: 'agy', args: ['acp'] },
  pi: { transport: 'pi-rpc', command: 'pi', args: [] },
  opencode: { transport: 'acp', command: 'opencode', args: ['acp'] },
  cursor: { transport: 'acp', command: 'agent', args: ['acp'] },
  deepseek_harness: { transport: 'acp', command: 'dsh', args: ['--profile', 'acp'] },
  codebuddy: { transport: 'acp', command: 'codebuddy', args: ['--acp'] },
  trae: { transport: 'codex-app-server', command: 'traecli', args: [] },
  acp_custom: { transport: 'acp', command: null, args: ['acp'] }
} as const satisfies Record<
  z.infer<typeof BuiltinEngineKindSchema>,
  { transport: TransportKind; command: string | null; args: readonly string[] }
>

export function engineDisplayName(engine: EngineKind): string {
  return ENGINE_DISPLAY_NAMES[engine as keyof typeof ENGINE_DISPLAY_NAMES] ?? engine.slice(7)
}

export function formatEngineVersion(engine: EngineKind, version: string): string {
  return engine === 'claude' ? version.replace(/\s+\(Claude Code\)$/i, '') : version
}

export function enginePreset(engine: EngineKind) {
  return (
    ENGINE_PRESETS[engine as keyof typeof ENGINE_PRESETS] ?? {
      transport: 'acp' as const,
      command: null,
      args: []
    }
  )
}

export function mapEngineKinds<T>(valueFor: (engine: EngineKind) => T): Record<EngineKind, T> {
  return Object.fromEntries(
    BuiltinEngineKindSchema.options.map((id) => [id, valueFor(id)])
  ) as Record<EngineKind, T>
}

export const AgentPermissionModeSchema = z.enum(['ask', 'accept-edits', 'auto', 'full-access'])
export type AgentPermissionMode = z.infer<typeof AgentPermissionModeSchema>

export function agentPermissionModes(engine: EngineKind): readonly AgentPermissionMode[] {
  if (engine === 'claude' || engine === 'codebuddy') return AgentPermissionModeSchema.options
  if (engine === 'codex' || engine === 'trae') return ['ask', 'auto', 'full-access']
  if (engine === 'antigravity') return ['ask', 'accept-edits', 'full-access']
  return ['ask', 'full-access']
}

export function defaultAgentPermission(
  engine: EngineKind,
  autoApprove: boolean,
  engineDefault?: AgentPermissionMode | null
): AgentPermissionMode {
  if (!autoApprove || engine === 'pi') return 'ask'
  const modes = agentPermissionModes(engine)
  if (engineDefault && modes.includes(engineDefault)) return engineDefault
  if (modes.includes('auto')) return 'auto'
  if (modes.includes('full-access')) return 'full-access'
  if (modes.includes('accept-edits')) return 'accept-edits'
  return 'ask'
}

export const AgentSchema = z.object({
  id: z.string().min(1),
  scope: AgentScopeSchema,
  projectId: z.string().nullable(),
  name: z.string().min(1),
  scopeSummary: z.string(),
  archivedAt: z.number().int().nullable().optional(),
  engine: EngineKindSchema,
  transport: TransportKindSchema,
  model: z.string().nullable(),
  reasoning: TurnReasoningSchema.nullish(),
  permissionMode: AgentPermissionModeSchema.nullish(),
  config: z.record(z.string(), z.unknown()),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type Agent = z.infer<typeof AgentSchema>

export const SetAgentArchivedInputSchema = z.object({ archived: z.boolean() })
export type SetAgentArchivedInput = z.infer<typeof SetAgentArchivedInputSchema>

export const ReorderProjectAgentsInputSchema = z.object({
  agentIds: z
    .array(z.string().min(1))
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, 'Agent IDs must be unique')
})
export type ReorderProjectAgentsInput = z.infer<typeof ReorderProjectAgentsInputSchema>

export const ReorderProjectAgentsResponseSchema = z.object({
  agents: z.array(AgentSchema),
  agentIds: z.array(z.string().min(1))
})
export type ReorderProjectAgentsResponse = z.infer<typeof ReorderProjectAgentsResponseSchema>

export const AVATAR_SHAPES = ['dome', 'cube', 'prism', 'cylinder', 'pyramid', 'sphere'] as const
export const AVATAR_COLOR_KEYS = [
  'sky',
  'strawberry',
  'mango',
  'mint',
  'grape',
  'tangerine',
  'lagoon',
  'raspberry',
  'lemon',
  'blueberry',
  'peach',
  'apple'
] as const

const AvatarToneSchema = z
  .number()
  .int()
  .min(0)
  .max(AVATAR_COLOR_KEYS.length - 1)
export const AvatarAppearanceSchema = z.strictObject({
  shape: z.enum(AVATAR_SHAPES),
  tone: AvatarToneSchema
})
export type AvatarAppearance = z.infer<typeof AvatarAppearanceSchema>

const StoredAvatarSchema = AvatarAppearanceSchema.strip().partial()

// Derive missing legacy fields without rewriting the stored avatar.
export function readAvatarAppearance(value: unknown, agentId = ''): AvatarAppearance {
  const stored =
    value && typeof value === 'object' ? StoredAvatarSchema.safeParse(value).data : undefined
  if (stored?.shape && stored.tone !== undefined) return { shape: stored.shape, tone: stored.tone }

  let seed = 0
  for (const char of agentId) seed = (seed * 31 + char.charCodeAt(0)) >>> 0

  return {
    shape: stored?.shape ?? AVATAR_SHAPES[seed % AVATAR_SHAPES.length]!,
    tone: stored?.tone ?? (seed >>> 8) % AVATAR_COLOR_KEYS.length
  }
}

export const AGENT_NAME_MAX_LENGTH = 40

// Disallow lone leading combining marks and combining marks immediately after spaces.
// Allows Unicode letters, digits, combining marks (for Thai/Latin/etc.), ASCII spaces, hyphens, underscores.
const AGENT_NAME_PATTERN = /^(?!.* \p{M})[\p{L}\p{N}_-][\p{L}\p{N}\p{M} _-]*$/u

export const AgentNameSchema = z
  .string()
  .regex(/^[^\p{C}\p{Zl}\p{Zp}\u00a0]*$/u)
  .transform((value) => value.trim().normalize('NFC'))
  .pipe(
    z
      .string()
      .min(1, 'Agent name is required')
      .refine(
        (value) => Array.from(value).length <= AGENT_NAME_MAX_LENGTH,
        `Agent name must be at most ${AGENT_NAME_MAX_LENGTH} characters`
      )
      .regex(
        AGENT_NAME_PATTERN,
        'Use 1–40 characters: letters in any language, digits, spaces, hyphens, or underscores (no @, <, >, /)'
      )
  )

export function normalizeAgentNameKey(name: string) {
  return name.normalize('NFC').toLowerCase()
}
export const CreateAgentInputSchema = z.object({
  scope: z.enum(['project', 'global']),
  projectId: z.string().nullable().default(null),
  name: AgentNameSchema,
  engine: EngineKindSchema,
  model: z.string().trim().min(1).nullable().default(null),
  reasoning: TurnReasoningSchema.nullish(),
  avatar: AvatarAppearanceSchema.optional(),
  learnPrompt: z.string().trim().optional(),
  config: z.record(z.string(), z.unknown()).default({})
})
export type CreateAgentInput = z.infer<typeof CreateAgentInputSchema>

export const CreateProjectAgentInputSchema = CreateAgentInputSchema.omit({
  scope: true,
  projectId: true
}).extend({
  welcomeMessage: z.string().trim().min(1).max(2000).optional()
})
export type CreateProjectAgentInput = z.input<typeof CreateProjectAgentInputSchema>

export const CreateManagedAgentInputSchema = CreateAgentInputSchema.pick({
  name: true,
  engine: true,
  model: true
})
  .extend({
    engine: EngineKindSchema.optional(),
    scope_summary: z.string().trim().min(1).max(160),
    identity_md: z.string().trim().min(1).max(12000)
  })
  .strict()
export type CreateManagedAgentInput = z.output<typeof CreateManagedAgentInputSchema>

export const CreateAgentBatchInputSchema = z
  .object({ agents: z.array(CreateManagedAgentInputSchema).min(1) })
  .strict()
export const CreateAgentToolInputSchema = z.union([
  CreateManagedAgentInputSchema,
  CreateAgentBatchInputSchema
])

export const EngineSignInModeSchema = z.enum(['background', 'terminal'])
export type EngineSignInMode = z.infer<typeof EngineSignInModeSchema>

const EngineAuthTerminalReasonSchema = z.enum([
  'browser-unavailable',
  'browser-disabled',
  'provider-interaction'
])

export const EngineCompatibilityIssueSchema = z.enum(['opencode-v1'])
export type EngineCompatibilityIssue = z.infer<typeof EngineCompatibilityIssueSchema>

export function engineCompatibilityIssue(
  engine: EngineKind,
  version: string | null
): EngineCompatibilityIssue | undefined {
  if (engine !== 'opencode' || !version) return
  const major = /\bv?(\d+)\.\d+\.\d+\b/i.exec(version)?.[1]
  return major !== undefined && Number(major) < 2 ? 'opencode-v1' : undefined
}

export const EngineProbeStatusSchema = z.object({
  engine: EngineKindSchema,
  transport: TransportKindSchema,
  available: z.boolean(),
  executablePath: z.string().nullable(),
  version: z.string().nullable(),
  compatibilityIssue: EngineCompatibilityIssueSchema.optional(),
  supportsModelDiscovery: z.boolean().optional(),
  defaultModel: z.string().min(1).nullable().optional(),
  defaultPermissionMode: AgentPermissionModeSchema.optional(),
  supportsSignIn: z.boolean().optional(),
  signInMode: EngineSignInModeSchema.optional(),
  signInTerminalReason: EngineAuthTerminalReasonSchema.optional(),
  supportsSignOut: z.boolean().optional(),
  signOutMode: EngineSignInModeSchema.optional(),
  signOutTerminalReason: EngineAuthTerminalReasonSchema.optional(),
  installable: z.boolean().optional()
})
export type EngineProbeStatus = z.infer<typeof EngineProbeStatusSchema>

export const EngineVersionUpdateSchema = z.object({
  engine: EngineKindSchema,
  installedVersion: z.string(),
  latestVersion: z.string()
})
export type EngineVersionUpdate = z.infer<typeof EngineVersionUpdateSchema>

const EngineSelectedVersionSchema = EngineVersionUpdateSchema.extend({
  executablePath: z.string().min(1)
})

export const EngineSelectedVersionUpdateSchema = z.discriminatedUnion('action', [
  EngineSelectedVersionSchema.extend({ action: z.literal('update'), updateTarget: z.string() }),
  EngineSelectedVersionSchema.extend({
    action: z.literal('manual'),
    reason: z.enum(['unknown-source', 'fixed-version', 'source-conflict']),
    manualUrl: z.url().optional()
  })
])
export type EngineSelectedVersionUpdate = z.infer<typeof EngineSelectedVersionUpdateSchema>

export const EngineVersionUpdatesResponseSchema = z.object({
  updates: z.array(EngineVersionUpdateSchema),
  managedUpdates: z.array(EngineVersionUpdateSchema),
  selectedUpdates: z.array(EngineSelectedVersionUpdateSchema).default([])
})
export type EngineVersionUpdatesResponse = z.infer<typeof EngineVersionUpdatesResponseSchema>

export const EngineModelOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  reasoningLevels: z.array(z.string().min(1)).optional(),
  defaultReasoning: z.string().optional(),
  contextWindow: z.number().int().positive().optional()
})
export type EngineModelOption = z.infer<typeof EngineModelOptionSchema>

export const EngineModelCatalogSchema = z.object({
  engine: EngineKindSchema,
  defaultModel: z.string().nullable(),
  models: z.array(EngineModelOptionSchema)
})
export type EngineModelCatalog = z.infer<typeof EngineModelCatalogSchema>

export const UpdateAgentInputSchema = z.object({
  permissionMode: AgentPermissionModeSchema.nullish(),
  name: CreateAgentInputSchema.shape.name.optional(),
  avatar: CreateAgentInputSchema.shape.avatar,
  model: z.string().trim().min(1).nullable().optional(),
  reasoning: TurnReasoningSchema.nullish(),
  engine: EngineKindSchema.optional()
})
export type UpdateAgentInput = z.infer<typeof UpdateAgentInputSchema>
