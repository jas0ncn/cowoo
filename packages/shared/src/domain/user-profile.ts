import { z } from 'zod'
import { MemoryEvidenceSchema } from './memory.js'
import { WooPreferencesSchema } from './woo-preferences.js'

export const USER_PROFILE_SECTION_IDS = [
  'identity',
  'work_style',
  'communication',
  'preferences',
  'constraints',
  'other'
] as const

export const UserProfileSectionIdSchema = z.enum(USER_PROFILE_SECTION_IDS)
export type UserProfileSectionId = z.infer<typeof UserProfileSectionIdSchema>

const id = z.string().trim().min(1).max(256)
const hash = z.string().regex(/^[0-9a-f]{64}$/)

export const UserProfileSourceRefSchema = z.strictObject({
  id,
  revision: z.int().positive(),
  hash
})
export type UserProfileSourceRef = z.infer<typeof UserProfileSourceRefSchema>

export const ProfileVisibilitySchema = z.enum(['woo', 'lead', 'team'])
export type ProfileVisibility = z.infer<typeof ProfileVisibilitySchema>
export const WorkHabitSchema = z.enum([
  'small_commits',
  'verify_changes',
  'plan_first',
  'show_preview',
  'brief_updates',
  'detailed_updates',
  'report_blockers'
])
export type WorkHabit = z.infer<typeof WorkHabitSchema>
export const ProfileProvenanceSchema = z.strictObject({
  visibility: ProfileVisibilitySchema.default('woo'),
  origin: z.enum(['observed', 'explicit', 'setting']).default('observed'),
  confidence: z.number().min(0).max(1).default(0),
  lastConfirmedAt: z.int().nonnegative().nullable().default(null)
})
export const WorkHabitViewSchema = ProfileProvenanceSchema.extend({
  habit: WorkHabitSchema,
  projects: z.int().nonnegative(),
  observations: z.int().nonnegative(),
  confirmed: z.boolean(),
  evidence: z.array(MemoryEvidenceSchema).max(5).default([]),
  projectId: id.optional()
})
export type WorkHabitView = z.infer<typeof WorkHabitViewSchema>
export const UserProfileItemSchema = ProfileProvenanceSchema.extend({
  subject: id.optional(),
  text: z
    .string()
    .trim()
    .min(1)
    .max(400)
    .regex(/^[^\r\n]+$/),
  sources: z.array(UserProfileSourceRefSchema).min(1).max(5)
})
export type UserProfileItem = z.infer<typeof UserProfileItemSchema>

export const UserProfileSectionSchema = z.strictObject({
  id: UserProfileSectionIdSchema,
  items: z.array(UserProfileItemSchema).min(1).max(8)
})
export type UserProfileSection = z.infer<typeof UserProfileSectionSchema>

export const UserProfileManifestSchema = z.strictObject({
  sections: z.array(UserProfileSectionSchema).max(USER_PROFILE_SECTION_IDS.length)
})
export type UserProfileManifest = z.infer<typeof UserProfileManifestSchema>

export const UserProfileProgressSchema = z.strictObject({
  phase: z.enum(['map', 'reduce']),
  completed: z.int().nonnegative(),
  total: z.int().positive()
})
export type UserProfileProgress = z.infer<typeof UserProfileProgressSchema>

export const UserProfileSnapshotSchema = z.strictObject({
  markdown: z.string(),
  manifest: UserProfileManifestSchema,
  revision: z.int().nonnegative(),
  contentHash: z.string(),
  generatedAt: z.int().nonnegative().nullable(),
  updatedAt: z.int().nonnegative().nullable(),
  pending: z.boolean(),
  dueAt: z.int().nonnegative().nullable(),
  running: z.boolean(),
  runningSince: z.int().nonnegative().nullable(),
  progress: UserProfileProgressSchema.nullable(),
  lastError: z.string().nullable()
})
export type UserProfileSnapshot = z.infer<typeof UserProfileSnapshotSchema>

export const UserProfileRevisionReasonSchema = z.enum(['preferences', 'reconciled', 'distilled'])
export type UserProfileRevisionReason = z.infer<typeof UserProfileRevisionReasonSchema>

export const UserProfileRevisionSummarySchema = z.strictObject({
  revision: z.int().positive(),
  createdAt: z.int().nonnegative(),
  reason: UserProfileRevisionReasonSchema,
  contentHash: z.string(),
  generatedAt: z.int().nonnegative().nullable()
})
export type UserProfileRevisionSummary = z.infer<typeof UserProfileRevisionSummarySchema>

export const UserProfileHistorySchema = z.strictObject({
  items: z.array(UserProfileRevisionSummarySchema)
})
export type UserProfileHistory = z.infer<typeof UserProfileHistorySchema>

export const UserProfileRevisionSchema = z.strictObject({
  revision: z.int().positive(),
  createdAt: z.int().nonnegative(),
  reason: UserProfileRevisionReasonSchema,
  markdown: z.string(),
  manifest: UserProfileManifestSchema,
  contentHash: z.string(),
  generatedAt: z.int().nonnegative().nullable(),
  updatedAt: z.int().nonnegative().nullable()
})
export type UserProfileRevision = z.infer<typeof UserProfileRevisionSchema>

export const UserProfileSourceSchema = z.strictObject({
  id,
  title: z.string(),
  revision: z.int().positive(),
  status: z.enum(['active', 'candidate', 'archived', 'forgotten', 'missing'])
})
export type UserProfileSource = z.infer<typeof UserProfileSourceSchema>

export const UserProfileViewSchema = UserProfileSnapshotSchema.extend({
  sharingVersion: hash.optional(),
  settingsVisibility: ProfileVisibilitySchema.default('team'),
  habits: z.array(WorkHabitViewSchema).default([]),
  preferences: WooPreferencesSchema.nullable(),
  sources: z.array(UserProfileSourceSchema)
})
export type UserProfileView = z.infer<typeof UserProfileViewSchema>

export const ProfileChoiceSchema = z.strictObject({
  sharingVersion: hash,
  operationId: id,
  subject: id,
  revision: z.int().nonnegative(),
  visibility: z.enum(['team', 'lead', 'woo', 'forgotten', 'dismiss'])
})

export const WooLetterLocaleSchema = z.enum([
  'en',
  'es',
  'id',
  'ja',
  'ko',
  'ru',
  'th',
  'zh-CN',
  'zh-TW'
])
const paragraph = z
  .string()
  .trim()
  .min(1)
  .max(360)
  .regex(/^[^\r\n]+$/)
export const WooLetterSchema = z.strictObject({ portrait: paragraph, collaboration: paragraph })
export type WooLetter = z.infer<typeof WooLetterSchema>
export const WooLetterViewSchema = z.strictObject({
  letter: WooLetterSchema.nullable(),
  composing: z.boolean(),
  recent: z
    .array(z.strictObject({ projectId: id, threadId: id, title: z.string(), project: z.string() }))
    .max(3)
})
export type WooLetterView = z.infer<typeof WooLetterViewSchema>
export const WooFeedbackSchema = z.strictObject({
  operationId: id,
  content: z.string().trim().min(1).max(500),
  title: z.string().trim().min(1).max(100),
  revision: z.int().nonnegative()
})
