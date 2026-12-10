import { z } from 'zod'

export const AutomationRunStatusSchema = z.enum(['running', 'done', 'error'])
export type AutomationRunStatus = z.infer<typeof AutomationRunStatusSchema>

export const AutomationRunContextSchema = z.enum(['new_thread', 'fixed_thread'])
export type AutomationRunContext = z.infer<typeof AutomationRunContextSchema>

export const AutomationCreatorSchema = z.enum(['user', 'agent'])
export type AutomationCreator = z.infer<typeof AutomationCreatorSchema>

export const AutomationSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1).nullable(),
  agentId: z.string().min(1).nullable(),
  name: z.string().min(1).max(120),
  prompt: z.string().min(1),
  schedule: z.string().min(1).max(100),
  runContext: AutomationRunContextSchema.nullable(),
  threadId: z.string().min(1).nullable(),
  enabled: z.boolean(),
  lastRunAt: z.number().int().nullable(),
  lastRunStatus: AutomationRunStatusSchema.nullable(),
  lastRunSummary: z.string().nullable(),
  nextRunAt: z.number().int().nullable(),
  createdBy: AutomationCreatorSchema,
  createdAt: z.number().int(),
  updatedAt: z.number().int()
})
export type Automation = z.infer<typeof AutomationSchema>

export const AutomationRunSchema = z.object({
  id: z.string().min(1),
  automationId: z.string().min(1),
  status: AutomationRunStatusSchema,
  output: z.string(),
  errorMessage: z.string().nullable(),
  threadId: z.string().min(1).nullable(),
  startedAt: z.number().int(),
  completedAt: z.number().int().nullable()
})
export type AutomationRun = z.infer<typeof AutomationRunSchema>

export const CreateAutomationInputSchema = z
  .object({
    projectId: z.string().min(1),
    agentId: z.string().min(1),
    name: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1),
    schedule: z.string().trim().min(1).max(100),
    runContext: AutomationRunContextSchema.default('new_thread'),
    threadId: z.string().min(1).nullable().optional(),
    enabled: z.boolean().optional(),
    createdBy: AutomationCreatorSchema.optional()
  })
  .strict()
export type CreateAutomationInput = z.infer<typeof CreateAutomationInputSchema>

export const UpdateAutomationInputSchema = z
  .object({
    projectId: z.string().min(1).optional(),
    agentId: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    prompt: z.string().trim().min(1).optional(),
    schedule: z.string().trim().min(1).max(100).optional(),
    runContext: AutomationRunContextSchema.optional(),
    threadId: z.string().min(1).nullable().optional(),
    enabled: z.boolean().optional()
  })
  .strict()
export type UpdateAutomationInput = z.infer<typeof UpdateAutomationInputSchema>
