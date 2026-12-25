import { z } from 'zod'
import { BuiltinEngineKindSchema } from '../domain/agent-schema.js'
import { ExternalSessionSourceKindSchema } from '../domain/session-reference-schema.js'
import { FileArtifactPreviewKindSchema } from '../domain/workspace-file-schema.js'

const outcome = z.enum(['success', 'failure'])
const count = z.enum(['none', 'one', 'multiple'])
const duration = z.enum(['under_1s', '1_to_5s', '5_to_15s', '15s_or_more'])

export const UsageEventSchema = z.discriminatedUnion('name', [
  z.strictObject({
    name: z.literal('project_created'),
    workspace_mode: z.enum(['local', 'worktree']),
    repository_count: count
  }),
  z.strictObject({
    name: z.literal('agent_turn_finished'),
    engine: z.union([BuiltinEngineKindSchema, z.literal('custom')]),
    outcome: z.enum(['success', 'failure', 'cancelled']),
    first_reply_time: duration.optional(),
    failure_kind: z.enum(['resume_failed', 'engine_error', 'turn_setup_failed']).optional()
  }),
  z.strictObject({
    name: z.literal('worktree_setup_finished'),
    source: z.enum(['manual', 'agent']),
    outcome,
    repository_count: count,
    failure_kind: z.enum(['mode_conflict', 'setup_failed']).optional()
  }),
  z.strictObject({
    name: z.literal('file_preview_finished'),
    file_type: z.enum([
      'video',
      'pdf',
      'text',
      ...FileArtifactPreviewKindSchema.options,
      'image',
      'unsupported',
      'unknown'
    ]),
    has_line: z.boolean(),
    outcome,
    load_time: duration,
    failure_kind: z.enum(['not_found', 'request_failed']).optional()
  }),
  z.strictObject({
    name: z.literal('external_session_opened'),
    source: ExternalSessionSourceKindSchema
  })
])

export type UsageEvent = z.infer<typeof UsageEventSchema>
export type UsageSettings = { available: boolean; enabled: boolean }

export function usageDuration(ms: number): z.infer<typeof duration> {
  if (ms < 1000) return 'under_1s'
  if (ms < 5000) return '1_to_5s'
  return ms < 15000 ? '5_to_15s' : '15s_or_more'
}

export function usageRepositoryCount(size: number): z.infer<typeof count> {
  return size === 0 ? 'none' : size === 1 ? 'one' : 'multiple'
}
