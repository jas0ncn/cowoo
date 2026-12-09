import { z } from 'zod'
import { PendingInteractionSchema } from './interaction-schema.js'
import { ThreadStatusSchema } from './thread-schema.js'

/** Cap returned completions per thread so counts 1..99 are exact and >=100 displays as "99+". */
export const THREAD_COMPLETION_CAP = 100

export const ThreadCompletionSchema = z.object({
  id: z.string().min(1),
  completedAt: z.number().int()
})
export type ThreadCompletion = z.infer<typeof ThreadCompletionSchema>

export const ThreadStatusSummarySchema = z.object({
  threadId: z.string().min(1),
  projectId: z.string().min(1),
  directAgentId: z.string().min(1).optional(),
  status: ThreadStatusSchema,
  recentCompletions: z.array(ThreadCompletionSchema),
  pendingConfirmHandoffIds: z.array(z.string().min(1)).default([])
})
export type ThreadStatusSummary = z.infer<typeof ThreadStatusSummarySchema>

export const ThreadStatusSummariesResponseSchema = z.object({
  summaries: z.array(ThreadStatusSummarySchema),
  pendingInteractions: z.array(PendingInteractionSchema)
})
export type ThreadStatusSummariesResponse = z.infer<typeof ThreadStatusSummariesResponseSchema>
