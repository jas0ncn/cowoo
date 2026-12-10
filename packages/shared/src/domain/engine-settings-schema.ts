import { z } from 'zod'
import { TurnReasoningSchema } from './turn-reasoning-schema.js'
import {
  CustomEngineNameSchema,
  EngineKindSchema,
  EngineSignInModeSchema,
  mapEngineKinds
} from './agent-schema.js'

export const EngineManagedInstallationSchema = z.object({
  executablePath: z.string().min(1),
  version: z.string().min(1),
  legacyExecutablePath: z.string().min(1).optional()
})
export type EngineManagedInstallation = z.infer<typeof EngineManagedInstallationSchema>

const EngineSourcePreferenceSchema = z.enum(['external', 'managed'])

export const EngineCliSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  executableOverride: z.string().trim().default(''),
  managedInstallation: EngineManagedInstallationSchema.optional(),
  preferredSource: EngineSourcePreferenceSchema.optional(),
  extraArgs: z.string().trim().default(''),
  defaultModel: z.string().trim().min(1).nullable().default(null),
  defaultReasoning: TurnReasoningSchema.nullish(),
  autoApprove: z.boolean().default(true),
  env: z.record(z.string(), z.string()).default({})
})
export type EngineCliSettings = z.infer<typeof EngineCliSettingsSchema>

export const UpdateEngineCliSettingsInputSchema = z.object({
  enabled: z.boolean().optional(),
  executableOverride: z.string().trim().optional(),
  preferredSource: EngineSourcePreferenceSchema.optional(),
  extraArgs: z.string().trim().optional(),
  defaultModel: z.string().trim().min(1).nullable().optional(),
  defaultReasoning: TurnReasoningSchema.nullish(),
  autoApprove: z.boolean().optional(),
  env: z.record(z.string(), z.string()).optional()
})
export type UpdateEngineCliSettingsInput = z.infer<typeof UpdateEngineCliSettingsInputSchema>

export const EngineSignInStatusResponseSchema = z.object({
  status: z.enum(['signed-in', 'signed-out', 'unknown']),
  signInOperation: z.enum(['running', 'failed']).optional()
})
export type EngineSignInStatusResponse = z.infer<typeof EngineSignInStatusResponseSchema>

export const StartEngineSignInResponseSchema = z.object({
  started: z.literal(true),
  mode: EngineSignInModeSchema
})
export type StartEngineSignInResponse = z.infer<typeof StartEngineSignInResponseSchema>

export const EngineSignOutResponseSchema = z.union([
  EngineSignInStatusResponseSchema.pick({ status: true }),
  z.object({ started: z.literal(true), mode: z.literal('terminal') })
])
export type EngineSignOutResponse = z.infer<typeof EngineSignOutResponseSchema>

export function configuredEngineExecutable(settings?: EngineCliSettings): string | undefined {
  return (
    settings?.executableOverride ||
    (settings?.preferredSource === 'managed'
      ? settings.managedInstallation?.executablePath
      : undefined)
  )
}

export const AllEngineCliSettingsSchema = z.record(EngineKindSchema, EngineCliSettingsSchema)
export type AllEngineCliSettings = Record<z.infer<typeof EngineKindSchema>, EngineCliSettings>

export function createDefaultEngineCliSettings(): AllEngineCliSettings {
  return mapEngineKinds((engine) =>
    EngineCliSettingsSchema.parse({ enabled: engine !== 'acp_custom' })
  )
}

export const CreateCustomEngineSchema = z.object({
  name: CustomEngineNameSchema,
  executableOverride: z.string().trim().min(1),
  extraArgs: z.string().trim().default(''),
  env: EngineCliSettingsSchema.shape.env
})
export type CreateCustomEngineInput = z.infer<typeof CreateCustomEngineSchema>

export const EngineOrderInputSchema = z.object({
  order: z
    .array(EngineKindSchema)
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length)
})
