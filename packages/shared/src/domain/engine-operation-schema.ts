import { z } from 'zod'
import { EngineKindSchema } from './agent-schema.js'

export const EngineInstallPreviewSchema = z.object({
  source: z.enum(['npm', 'antigravity', 'cursor', 'trae']),
  packageName: z.string().optional(),
  runtime: z.literal('node').optional(),
  installDirectory: z.string(),
  selectsManaged: z.boolean(),
  requiresSignIn: z.boolean()
})
export type EngineInstallPreview = z.infer<typeof EngineInstallPreviewSchema>

export const EngineOperationKindSchema = z.enum(['install', 'update', 'uninstall'])
export type EngineOperationKind = z.infer<typeof EngineOperationKindSchema>

export const StartEngineOperationSchema = z.object({
  kind: EngineOperationKindSchema,
  requestId: z.uuid().optional(),
  updateTarget: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
})
export const EngineOperationErrorSchema = z.enum([
  'engine-in-use',
  'download-failed',
  'operation-failed',
  'not-installed',
  'already-installed',
  'stale-update-target',
  'version-unchanged'
])
export type EngineOperationError = z.infer<typeof EngineOperationErrorSchema>

export const EngineOperationSchema = z.object({
  id: z.uuid(),
  engine: EngineKindSchema,
  kind: EngineOperationKindSchema,
  status: z.enum(['running', 'succeeded', 'failed']),
  error: EngineOperationErrorSchema.optional()
})
export type EngineOperation = z.infer<typeof EngineOperationSchema>

export const EngineInstallPreviewResponseSchema = z.object({ preview: EngineInstallPreviewSchema })
export const EngineOperationResponseSchema = z.object({ operation: EngineOperationSchema })
export const EngineOperationsResponseSchema = z.object({
  operations: z.array(EngineOperationSchema)
})
