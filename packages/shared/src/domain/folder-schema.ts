import { z } from 'zod'
import { ProjectRepoSchema } from './project-schema.js'
export const DroppedFolderFingerprintSchema = z.object({
  name: z.string().trim().min(1).max(255),
  childNames: z.array(z.string().min(1).max(255)).max(200).default([]),
  hasGit: z.boolean().optional()
})
export type DroppedFolderFingerprint = z.infer<typeof DroppedFolderFingerprintSchema>

export const ResolveLocalWorkspaceFolderInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('path'),
    path: z.string().trim().min(1).max(2000)
  }),
  DroppedFolderFingerprintSchema.omit({ hasGit: true }).extend({ kind: z.literal('fingerprint') })
])
export type ResolveLocalWorkspaceFolderInput = z.infer<
  typeof ResolveLocalWorkspaceFolderInputSchema
>

export const ResolvedProjectFolderSchema = z.object({
  subpath: z.string(), // '' when targeting project root itself; POSIX relative path otherwise
  absolutePath: z.string().min(1),
  displayName: z.string().min(1),
  isProjectRoot: z.boolean()
})
export type ResolvedProjectFolder = z.infer<typeof ResolvedProjectFolderSchema>

export const ResolveLocalWorkspaceFolderErrorCodeSchema = z.enum([
  'outside_project',
  'not_found',
  'not_directory',
  'unreadable',
  'no_project_folder'
])
export type ResolveLocalWorkspaceFolderErrorCode = z.infer<
  typeof ResolveLocalWorkspaceFolderErrorCodeSchema
>

export const ResolveLocalWorkspaceFolderResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('resolved'), folder: ResolvedProjectFolderSchema }),
  z.object({
    status: z.literal('ambiguous'),
    candidates: z.array(ResolvedProjectFolderSchema).min(2).max(20)
  }),
  z.object({
    status: z.literal('error'),
    code: ResolveLocalWorkspaceFolderErrorCodeSchema,
    message: z.string().min(1)
  })
])
export type ResolveLocalWorkspaceFolderResponse = z.infer<
  typeof ResolveLocalWorkspaceFolderResponseSchema
>
export const ResolveProjectFolderDropInputSchema = z.object({
  folders: z.array(DroppedFolderFingerprintSchema).min(1).max(32)
})
export type ResolveProjectFolderDropInput = z.infer<typeof ResolveProjectFolderDropInputSchema>

export const ResolvedProjectFolderMatchSchema = z.object({
  name: z.string().min(1),
  status: z.enum(['resolved', 'ambiguous', 'not_found']),
  candidates: z.array(ProjectRepoSchema).max(20)
})
export type ResolvedProjectFolderMatch = z.infer<typeof ResolvedProjectFolderMatchSchema>

export const ResolveProjectFolderDropResponseSchema = z.object({
  results: z.array(ResolvedProjectFolderMatchSchema)
})
export type ResolveProjectFolderDropResponse = z.infer<
  typeof ResolveProjectFolderDropResponseSchema
>
