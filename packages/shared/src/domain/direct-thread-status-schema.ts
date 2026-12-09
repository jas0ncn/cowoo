import { z } from 'zod'
import { ThreadStatusSchema } from './thread-schema.js'
import { THREAD_COMPLETION_CAP, ThreadCompletionSchema } from './thread-status-summary-schema.js'

/** Cap returned completions per direct thread so counts 1..99 are exact and >=100 displays as "99+". */
export const DIRECT_THREAD_COMPLETION_CAP = THREAD_COMPLETION_CAP

export const DirectThreadCompletionSchema = ThreadCompletionSchema
export type DirectThreadCompletion = z.infer<typeof DirectThreadCompletionSchema>

export const DirectThreadSummarySchema = z.object({
  threadId: z.string().min(1),
  projectId: z.string().min(1),
  agentId: z.string().min(1),
  status: ThreadStatusSchema,
  recentCompletions: z.array(DirectThreadCompletionSchema)
})
export type DirectThreadSummary = z.infer<typeof DirectThreadSummarySchema>

export const DirectThreadSummariesResponseSchema = z.object({
  summaries: z.array(DirectThreadSummarySchema)
})
export type DirectThreadSummariesResponse = z.infer<typeof DirectThreadSummariesResponseSchema>
