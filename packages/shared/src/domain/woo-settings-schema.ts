import { z } from 'zod'
import { AgentPermissionModeSchema, EngineKindSchema } from './agent-schema.js'
import { WooDirectOwnerSchema } from './connector-schema.js'
import { TurnReasoningSchema } from './turn-reasoning-schema.js'

export const WooSettingsSchema = z.strictObject({
  engine: EngineKindSchema.nullable(),
  model: z.string().trim().min(1).max(256).nullable(),
  permissionMode: AgentPermissionModeSchema,
  reasoning: TurnReasoningSchema.nullable(),
  projectDirectory: z
    .string()
    .min(1)
    .refine((path) => !path.includes('\0')),
  initiative: z.enum(['quiet', 'balanced', 'active']).optional(),
  dailyReviewEnabled: z.boolean(),
  dailyReviewTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  feishuOwner: WooDirectOwnerSchema.nullable().optional()
})
export type WooSettings = z.infer<typeof WooSettingsSchema>

// Review, profile distillation and letters require tool-free inference.
export function supportsWooReview(engine: WooSettings['engine']) {
  return engine === 'claude' || engine === 'codex' || engine === 'pi' || engine === 'opencode'
}
