import { z } from 'zod'
import { WorkspaceModeSchema } from './project-schema.js'
import {
  AgentPermissionModeSchema,
  EngineKindSchema,
  TransportKindSchema,
  type Agent
} from './agent-schema.js'

export const ThreadStatusSchema = z.enum(['idle', 'running', 'paused_guard', 'archived'])
export type ThreadStatus = z.infer<typeof ThreadStatusSchema>

export const WorktreeRefSchema = z.object({
  repoName: z.string().min(1),
  path: z.string().min(1),
  branch: z.string().min(1)
})
export type WorktreeRef = z.infer<typeof WorktreeRefSchema>

export const THREAD_PREVIEW_LENGTH = 320

export const ThreadActivitySchema = z.object({
  latestTextMessage: z
    .object({
      id: z.string().min(1),
      createdAt: z.number().int(),
      text: z.string()
    })
    .optional(),
  participantAgentIds: z.array(z.string().min(1))
})
export type ThreadActivity = z.infer<typeof ThreadActivitySchema>

export const LocalThreadWorkspaceInputSchema = z.object({
  mode: z.enum(['existing', 'create']),
  path: z.string().trim().min(1).max(500)
})
export type LocalThreadWorkspaceInput = z.infer<typeof LocalThreadWorkspaceInputSchema>

export const ProjectSubdirectorySchema = z.object({
  subpath: z.string().min(1),
  itemCount: z.number().int().nonnegative()
})
export type ProjectSubdirectory = z.infer<typeof ProjectSubdirectorySchema>

export const ProjectSubdirectoriesResponseSchema = z.object({
  rootPath: z.string().min(1),
  rootName: z.string().min(1),
  subdirectories: z.array(ProjectSubdirectorySchema)
})
export type ProjectSubdirectoriesResponse = z.infer<typeof ProjectSubdirectoriesResponseSchema>

export const ThreadAgentOverrideSchema = z.object({
  model: z.string().nullable().optional(),
  permissionMode: AgentPermissionModeSchema.nullable().optional()
})
export type ThreadAgentOverride = z.infer<typeof ThreadAgentOverrideSchema>

export const ThreadAgentOverridesSchema = z.record(z.string().min(1), ThreadAgentOverrideSchema)
export type ThreadAgentOverrides = z.infer<typeof ThreadAgentOverridesSchema>

export const UpdateThreadAgentOptionsInputSchema = z
  .object({
    agentId: z.string().min(1),
    model: z.string().nullable().optional(),
    permissionMode: AgentPermissionModeSchema.nullable().optional()
  })
  .refine((data) => data.model !== undefined || data.permissionMode !== undefined, {
    message: 'At least one option must be provided'
  })
export type UpdateThreadAgentOptionsInput = z.infer<typeof UpdateThreadAgentOptionsInputSchema>

export const ThreadSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  directAgentId: z.string().optional(),
  title: z.string().min(1),
  pinned: z.boolean().default(false),
  workspaceMode: WorkspaceModeSchema,
  localWorkspaceSubpath: z.string().min(1).optional(),
  worktrees: z.array(WorktreeRefSchema),
  agentOverrides: ThreadAgentOverridesSchema.optional(),
  status: ThreadStatusSchema,
  archivedAt: z.number().int().nullable().optional(),
  lastCompletedAt: z.number().int().optional(),
  lastUserMessageAt: z.number().int().optional(),
  activity: ThreadActivitySchema.optional(),
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type Thread = z.infer<typeof ThreadSchema>

export function resolveThreadAgent(
  agent: Agent,
  thread?: Pick<Thread, 'agentOverrides'> | null
): Agent {
  const override = thread?.agentOverrides?.[agent.id]
  if (!override) return agent
  const hasModel = Object.prototype.hasOwnProperty.call(override, 'model')
  const hasPermission = Object.prototype.hasOwnProperty.call(override, 'permissionMode')
  if (!hasModel && !hasPermission) return agent
  return {
    ...agent,
    ...(hasModel ? { model: override.model ?? null } : {}),
    ...(hasPermission ? { permissionMode: override.permissionMode ?? undefined } : {})
  }
}

export function isThreadArchived(
  thread: Pick<Thread, 'status' | 'archivedAt'> | null | undefined
): boolean {
  return Boolean(thread && (thread.status === 'archived' || thread.archivedAt != null))
}

export const UnarchiveThreadInputSchema = z.object({
  restorePinned: z.boolean().optional().default(false)
})
export type UnarchiveThreadInput = z.infer<typeof UnarchiveThreadInputSchema>

export const ArchiveThreadResponseSchema = z.object({
  thread: ThreadSchema,
  previousPinned: z.boolean()
})
export type ArchiveThreadResponse = z.infer<typeof ArchiveThreadResponseSchema>

export const CreateThreadInputSchema = z.object({
  projectId: z.string().min(1),
  title: z.string().trim().min(1).max(120).optional(),
  workspaceMode: WorkspaceModeSchema.optional(),
  localWorkspace: LocalThreadWorkspaceInputSchema.optional(),
  agentOverrides: ThreadAgentOverridesSchema.optional()
})
export type CreateThreadInput = z.infer<typeof CreateThreadInputSchema>

export const UpdateThreadInputSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  pinned: z.boolean().optional()
})
export type UpdateThreadInput = z.infer<typeof UpdateThreadInputSchema>

export const BranchThreadInputSchema = z.object({
  sourceMessageId: z.string().min(1)
})
export type BranchThreadInput = z.infer<typeof BranchThreadInputSchema>

export const SetupThreadWorktreeInputSchema = z.object({
  repos: z.array(z.string().trim().min(1)).min(1),
  branchName: z.string().trim().min(1).max(120)
})
export type SetupThreadWorktreeInput = z.infer<typeof SetupThreadWorktreeInputSchema>

export const ThreadAgentSessionSchema = z.object({
  threadId: z.string().min(1),
  agentId: z.string().min(1),
  transport: TransportKindSchema,
  engine: EngineKindSchema,
  nativeSessionId: z.string().min(1),
  updatedAt: z.number().int()
})
export type ThreadAgentSession = z.infer<typeof ThreadAgentSessionSchema>
