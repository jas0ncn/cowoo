import { z } from 'zod'
import { AgentPermissionModeSchema, EngineKindSchema } from './agent-schema.js'
import { ChiefDirectOwnerSchema } from './connector-schema.js'
import { TurnReasoningSchema } from './turn-reasoning-schema.js'

export const ChiefSettingsSchema = z.strictObject({
  engine: EngineKindSchema.nullable(),
  model: z.string().trim().min(1).max(256).nullable(),
  permissionMode: AgentPermissionModeSchema,
  reasoning: TurnReasoningSchema.nullable(),
  projectDirectory: z
    .string()
    .min(1)
    .refine((path) => !path.includes('\0')),
  dailyReviewEnabled: z.boolean(),
  dailyReviewTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  feishuOwner: ChiefDirectOwnerSchema.nullable().optional()
})
export type ChiefSettings = z.infer<typeof ChiefSettingsSchema>
