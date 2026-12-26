import { z } from 'zod'
import { UpdateWooPreferencesSchema } from './woo-preferences.js'

const id = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\p{Cc}]+$/u)
const time = z.int().nonnegative()
const revision = z.int().positive()
const operation = z.strictObject({ operationId: id })
export const MemorySubjectSchema = z.discriminatedUnion('ownerType', [
  z.strictObject({ ownerType: z.literal('user'), ownerId: z.literal('local') }),
  z.strictObject({ ownerType: z.literal('agent'), ownerId: id })
])
export type MemorySubject = z.infer<typeof MemorySubjectSchema>
export const MemoryTargetSchema = z.discriminatedUnion('audience', [
  z.strictObject({ audience: z.literal('global') }),
  z.strictObject({ audience: z.literal('project'), projectId: id })
])
export type MemoryTarget = z.infer<typeof MemoryTargetSchema>
export const MemoryDraftSchema = z.strictObject({
  title: z.string().trim().min(1).max(240),
  content: z.string().max(1_000_000),
  kind: z.enum(['preference', 'fact', 'context', 'constraint', 'knowledge']),
  form: z.enum(['fact', 'note']),
  key: id.optional(),
  projectId: id.optional(),
  pinned: z.boolean().default(false),
  expiresAt: time.nullable().default(null)
})
export type MemoryDraft = z.input<typeof MemoryDraftSchema>
export const MemoryRecordSchema = MemoryDraftSchema.extend({
  id,
  revision,
  createdAt: time,
  updatedAt: time,
  source: z.enum(['manual', 'explicit', 'inferred', 'distilled']),
  status: z.enum(['active', 'candidate', 'archived', 'forgotten'])
}).and(MemorySubjectSchema)
export type MemoryRecord = z.infer<typeof MemoryRecordSchema>
export const SharedMemorySchema = MemoryDraftSchema.pick({
  title: true,
  content: true,
  kind: true,
  form: true,
  expiresAt: true
}).extend({ id, revision, shared: z.literal(true) })
export const MemoryViewSchema = z.union([MemoryRecordSchema, SharedMemorySchema])
export type MemoryView = z.infer<typeof MemoryViewSchema>

export const MemoryEvidenceSchema = z
  .strictObject({
    messageId: id,
    threadId: id,
    projectId: id.optional(),
    scene: id,
    at: time,
    author: z.enum(['user', 'agent']),
    trust: z.enum(['owner', 'local-agent'])
  })
  .refine((v) => (v.author === 'user') === (v.trust === 'owner'))
export type MemoryEvidence = z.infer<typeof MemoryEvidenceSchema>
export const MemoryGrantSchema = z.strictObject({
  memoryId: id,
  target: MemoryTargetSchema,
  approvedRevision: revision,
  grantedAt: time,
  grantedBy: z.literal('local')
})
export const MemoryQuerySchema = z.strictObject({
  projectId: id.nullable().optional(),
  query: z.string().trim().min(1).max(128).optional(),
  key: id.optional(),
  status: z.enum(['active', 'candidate', 'archived']).default('active'),
  visibility: z.enum(['private', 'shared']).optional(),
  pinned: z.boolean().optional(),
  limit: z.int().min(1).max(50).default(20),
  offset: z.int().nonnegative().max(1_000_000).default(0)
})
export type MemoryQuery = z.input<typeof MemoryQuerySchema>
export const MemoryPageSchema = z.strictObject({
  items: z.array(MemoryViewSchema).max(50),
  nextOffset: time.nullable()
})
export type MemoryPage = z.infer<typeof MemoryPageSchema>

const refs = z.array(id).min(1).max(20).optional()
export const MemoryLearnSchema = operation.extend({ draft: MemoryDraftSchema, messageIds: refs })
export const MemoryRevisionSchema = operation.extend({ id, revision })
export const MemoryPatchSchema = z
  .strictObject({
    title: MemoryDraftSchema.shape.title.optional(),
    content: MemoryDraftSchema.shape.content.optional(),
    kind: MemoryDraftSchema.shape.kind.optional(),
    pinned: z.boolean().optional(),
    expiresAt: time.nullable().optional()
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined))
export const MemoryCorrectSchema = MemoryRevisionSchema.extend({
  patch: MemoryPatchSchema,
  messageIds: refs
})
export const MemoryShareSchema = MemoryRevisionSchema.extend({ target: MemoryTargetSchema })
export const MemoryProposalSchema = MemoryShareSchema.extend({ proposalId: id, expiresAt: time })
export const MemoryApprovalSchema = MemoryRevisionSchema.extend({
  proposalId: id,
  target: MemoryTargetSchema,
  approve: z.boolean()
})
export const MemoryUndoSchema = MemoryRevisionSchema.extend({ previousOperationId: id })
export const MemoryProfileUpdateSchema = UpdateWooPreferencesSchema.extend({ operationId: id })
export const MemoryActionSchema = z.enum([
  'create',
  'update',
  'archive',
  'restore',
  'confirm',
  'dismiss',
  'forget',
  'grant',
  'revoke'
])
export type MemoryAction = z.infer<typeof MemoryActionSchema>
export const MemoryEventSchema = z.strictObject({
  memoryId: id,
  revision,
  action: MemoryActionSchema,
  at: time
})
export const MemoryExplanationSchema = z.strictObject({
  memoryId: id,
  evidence: z.array(MemoryEvidenceSchema).max(100),
  events: z.array(MemoryEventSchema).max(100),
  grants: z.array(MemoryGrantSchema)
})
export const MemoryReceiptSchema = z.strictObject({
  id,
  revision,
  status: z.enum(['recorded', 'updated', 'pending'])
})
export type MemoryReceipt = z.infer<typeof MemoryReceiptSchema>
export const MemoryFailureSchema = z.strictObject({
  status: z.enum(['forbidden', 'conflict', 'invalid', 'not_found']),
  reason: z.string().max(200).optional()
})
export const MemoryResultSchema = z.union([
  MemoryReceiptSchema,
  MemoryFailureSchema,
  MemoryProposalSchema,
  z.strictObject({ status: z.literal('ignored'), reason: z.string().max(200) })
])

export type MemoryProposal = z.infer<typeof MemoryProposalSchema>
export type MemoryExplanation = z.infer<typeof MemoryExplanationSchema>
export type RecentMemoryChange = Omit<z.infer<typeof MemoryUndoSchema>, 'operationId'> & {
  status: 'recorded' | 'updated'
  expiresAt: number
}
export type MemoryAudienceSummary = { targets: MemoryTarget[]; global: boolean; projects: string[] }
