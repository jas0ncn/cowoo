import { z } from 'zod'

export const ExternalSessionSourceKindSchema = z.enum([
  'codex',
  'cursor',
  'antigravity-ide',
  'antigravity-cli',
  'claude'
])
export type ExternalSessionSourceKind = z.infer<typeof ExternalSessionSourceKindSchema>

export const SessionSourceKindSchema = z.enum([
  'cowoo',
  'codex',
  'cursor',
  'antigravity-ide',
  'antigravity-cli',
  'claude'
])
export type SessionSourceKind = z.infer<typeof SessionSourceKindSchema>

export const ExternalSessionGroupKeySchema = z.enum(['codex', 'cursor', 'antigravity', 'claude'])
export type ExternalSessionGroupKey = z.infer<typeof ExternalSessionGroupKeySchema>

export const SessionGroupKeySchema = z.enum(['cowoo', 'codex', 'cursor', 'antigravity', 'claude'])
export type SessionGroupKey = z.infer<typeof SessionGroupKeySchema>

export const ExternalSessionViewModeSchema = z.enum(['by_project', 'by_time'])
export type ExternalSessionViewMode = z.infer<typeof ExternalSessionViewModeSchema>

export const ExternalSessionProjectGroupKindSchema = z.enum([
  'cowoo_project',
  'git_repo',
  'directory',
  'ungrouped'
])
export type ExternalSessionProjectGroupKind = z.infer<
  typeof ExternalSessionProjectGroupKindSchema
>

export const ExternalSessionGroupBadgeSchema = z.object({
  id: z.string().min(1),
  kind: ExternalSessionProjectGroupKindSchema,
  label: z.string().min(1),
  disambiguator: z.string().nullable().default(null),
  pathMissing: z.boolean().default(false)
})
export type ExternalSessionGroupBadge = z.infer<typeof ExternalSessionGroupBadgeSchema>

export const MAX_SESSION_MENTIONS_PER_MESSAGE = 5
export const COWOO_SESSION_DRAG_MIME = 'application/x-cowoo-session-ref'

export function sessionSourceToGroup(source: SessionSourceKind): SessionGroupKey {
  if (source === 'antigravity-ide' || source === 'antigravity-cli') {
    return 'antigravity'
  }
  return source
}

export function externalSourceToGroup(source: ExternalSessionSourceKind): ExternalSessionGroupKey {
  if (source === 'antigravity-ide' || source === 'antigravity-cli') {
    return 'antigravity'
  }
  return source
}

export const SessionRefSchema = z.object({
  source: SessionSourceKindSchema,
  sessionId: z.string().min(1)
})
export type SessionRef = z.infer<typeof SessionRefSchema>

export function formatSessionRefKey(ref: SessionRef): string {
  return `${ref.source}:${ref.sessionId}`
}

export function parseSessionRefKey(raw: string): SessionRef | null {
  const colon = raw.indexOf(':')
  if (colon <= 0 || colon === raw.length - 1) return null
  const source = SessionSourceKindSchema.safeParse(raw.slice(0, colon))
  const sessionId = raw.slice(colon + 1)
  if (!source.success || !sessionId) return null
  return { source: source.data, sessionId }
}

export const SessionSummarySchema = z.object({
  source: SessionSourceKindSchema,
  group: SessionGroupKeySchema,
  sessionId: z.string().min(1),
  sessionKey: z.string().min(1),
  title: z.string().min(1),
  preview: z.string().default(''),
  cwd: z.string().nullable(),
  projectId: z.string().nullable(),
  updatedAt: z.number().int(),
  createdAt: z.number().int(),
  turnCount: z.number().int().nonnegative(),
  hasArtifacts: z.boolean().default(false),
  available: z.boolean().default(true),
  projectGroup: ExternalSessionGroupBadgeSchema.optional()
})
export type SessionSummary = z.infer<typeof SessionSummarySchema>

export const SessionArtifactRefSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1)
})
export type SessionArtifactRef = z.infer<typeof SessionArtifactRefSchema>

export const SessionTurnStepSchema = z.object({
  kind: z.enum(['thinking', 'tool']),
  name: z.string().min(1),
  summary: z.string().default(''),
  status: z.enum(['ok', 'error']).optional()
})
export type SessionTurnStep = z.infer<typeof SessionTurnStepSchema>

export const SessionTurnSchema = z.object({
  index: z.number().int().nonnegative(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  timestamp: z.number().int().nullable(),
  steps: z.array(SessionTurnStepSchema).default([]),
  truncated: z.boolean().default(false)
})
export type SessionTurn = z.infer<typeof SessionTurnSchema>

export const SessionTranscriptPageSchema = z.object({
  summary: SessionSummarySchema,
  turns: z.array(SessionTurnSchema),
  totalTurns: z.number().int().nonnegative(),
  hasMoreOlder: z.boolean(),
  oldestTurnIndex: z.number().int().nonnegative().nullable(),
  artifacts: z.array(SessionArtifactRefSchema).default([]),
  revision: z.string()
})
export type SessionTranscriptPage = z.infer<typeof SessionTranscriptPageSchema>

export const ExternalSessionGroupSummarySchema = z.object({
  group: ExternalSessionGroupKeySchema,
  total: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  sessions: z.array(SessionSummarySchema)
})
export type ExternalSessionGroupSummary = z.infer<typeof ExternalSessionGroupSummarySchema>

export const ExternalSessionsListResponseSchema = z.object({
  total: z.number().int().nonnegative(),
  groups: z.array(ExternalSessionGroupSummarySchema),
  sessions: z.array(SessionSummarySchema).default([]),
  hasMore: z.boolean().default(false)
})
export type ExternalSessionsListResponse = z.infer<typeof ExternalSessionsListResponseSchema>

export const ExternalSessionProjectGroupSchema = z.object({
  id: z.string().min(1),
  kind: ExternalSessionProjectGroupKindSchema,
  label: z.string().min(1),
  disambiguator: z.string().nullable().default(null),
  projectId: z.string().nullable().default(null),
  canonicalPath: z.string().nullable().default(null),
  paths: z.array(z.string()).default([]),
  pathMissing: z.boolean().default(false),
  total: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  latestUpdatedAt: z.number().int(),
  sessions: z.array(SessionSummarySchema)
})
export type ExternalSessionProjectGroup = z.infer<typeof ExternalSessionProjectGroupSchema>

export const ExternalSessionsGroupedResponseSchema = z.object({
  totalSessions: z.number().int().nonnegative(),
  totalRegularGroups: z.number().int().nonnegative(),
  hasMoreGroups: z.boolean(),
  remainingRegularGroups: z.number().int().nonnegative(),
  availableSourceGroups: z.array(ExternalSessionGroupKeySchema),
  groups: z.array(ExternalSessionProjectGroupSchema),
  ungrouped: ExternalSessionProjectGroupSchema.nullable(),
  activeGroupId: z.string().nullable().default(null)
})
export type ExternalSessionsGroupedResponse = z.infer<typeof ExternalSessionsGroupedResponseSchema>

export const ExternalSessionGroupSessionsResponseSchema = z.object({
  groupId: z.string().min(1),
  total: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  sessions: z.array(SessionSummarySchema)
})
export type ExternalSessionGroupSessionsResponse = z.infer<
  typeof ExternalSessionGroupSessionsResponseSchema
>

export const ProjectExternalSessionsResponseSchema = ExternalSessionsListResponseSchema.extend({
  projectId: z.string().min(1)
})
export type ProjectExternalSessionsResponse = z.infer<typeof ProjectExternalSessionsResponseSchema>

export const SessionMentionItemSchema = SessionSummarySchema.extend({
  referencedInThread: z.boolean().default(false),
  crossProject: z.boolean().default(false),
  workspaceLabel: z.string().nullable().default(null)
})
export type SessionMentionItem = z.infer<typeof SessionMentionItemSchema>

export const SessionMentionsResponseSchema = z.object({
  items: z.array(SessionMentionItemSchema),
  totalInProject: z.number().int().nonnegative()
})
export type SessionMentionsResponse = z.infer<typeof SessionMentionsResponseSchema>

export const ExternalSessionAccessPolicySchema = z.enum(['referenced_only', 'project_search'])
export type ExternalSessionAccessPolicy = z.infer<typeof ExternalSessionAccessPolicySchema>

export const ExternalSessionSourceStatusSchema = z.object({
  group: ExternalSessionGroupKeySchema,
  enabled: z.boolean(),
  available: z.boolean(),
  paths: z.array(z.string()),
  sessionCount: z.number().int().nonnegative(),
  error: z.string().nullable().default(null)
})
export type ExternalSessionSourceStatus = z.infer<typeof ExternalSessionSourceStatusSchema>

export const ExternalSessionEnabledGroupsSchema = z.object({
  codex: z.boolean(),
  cursor: z.boolean(),
  antigravity: z.boolean(),
  claude: z.boolean()
})

export const ExternalSessionSettingsSchema = z.object({
  enabledGroups: ExternalSessionEnabledGroupsSchema,
  accessPolicy: ExternalSessionAccessPolicySchema
})
export type ExternalSessionSettings = z.infer<typeof ExternalSessionSettingsSchema>

export const ExternalSessionSettingsResponseSchema = z.object({
  settings: ExternalSessionSettingsSchema,
  sources: z.array(ExternalSessionSourceStatusSchema)
})
export type ExternalSessionSettingsResponse = z.infer<typeof ExternalSessionSettingsResponseSchema>

export const UpdateExternalSessionSettingsInputSchema = z.object({
  enabledGroups: ExternalSessionEnabledGroupsSchema.partial().optional(),
  accessPolicy: ExternalSessionAccessPolicySchema.optional()
})
export type UpdateExternalSessionSettingsInput = z.infer<
  typeof UpdateExternalSessionSettingsInputSchema
>
