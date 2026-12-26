import { z } from 'zod'
import { HandoffStatusSchema } from './handoff-schema.js'
import { ThreadStatusSchema } from './thread-schema.js'

const id = z.string().trim().min(1).max(200)
const page = {
  projectId: id.optional(),
  limit: z.number().int().min(1).max(30).default(10),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0)
}
export const WooWorkOverviewSchema = z.strictObject({
  ...page,
  status: ThreadStatusSchema.exclude(['archived']).optional(),
  since: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Inclusive thread update time in Unix milliseconds.')
})
export const WooAgentMatchSchema = z.strictObject({
  ...page,
  query: z
    .string()
    .trim()
    .max(240)
    .default('')
    .describe('Space-separated role keywords. Leave empty to list project members.')
})
export const WooDispatchListSchema = z.strictObject({
  ...page,
  agentId: id.optional(),
  threadId: id.optional(),
  requestId: id.optional(),
  status: HandoffStatusSchema.optional()
})
export const WooDispatchCancelSchema = z.strictObject({ messageId: id })

export type WooWorkOverview = z.infer<typeof WooWorkOverviewSchema>
export type WooAgentMatch = z.infer<typeof WooAgentMatchSchema>
export type WooDispatchList = z.infer<typeof WooDispatchListSchema>
