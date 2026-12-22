import { z } from 'zod'

export const WooPreferencesSchema = z.strictObject({
  name: z
    .string()
    .trim()
    .max(64)
    .regex(/^[^\r\n]*$/),
  workStyle: z.enum(['planner', 'builder', 'explorer']),
  temperament: z.enum(['deliberate', 'decisive', 'curious']),
  replyFormat: z.enum(['summary', 'steps', 'detail']),
  tone: z.enum(['warm', 'direct', 'playful']),
  about: z.string().trim().max(1500)
})
export type WooPreferences = z.infer<typeof WooPreferencesSchema>

export const WooPreferenceSnapshotSchema = z.strictObject({
  preferences: WooPreferencesSchema,
  lookBack: z.boolean().nullable().optional(),
  suggestedName: z.string(),
  revision: z.number().int().nonnegative()
})
export type WooPreferenceSnapshot = z.infer<typeof WooPreferenceSnapshotSchema>
export const UpdateWooPreferencesSchema = WooPreferenceSnapshotSchema.omit({
  suggestedName: true,
  lookBack: true
})
export const WooLookBackSchema = z.strictObject({ enabled: z.boolean() })
export const WooReviewStatusSchema = z.enum(['idle', 'pending', 'running', 'completed', 'failed'])
export type WooReviewStatus = z.infer<typeof WooReviewStatusSchema>
