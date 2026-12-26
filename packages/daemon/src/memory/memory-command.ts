import { MemoryError, localOwner } from './memory-reader.js'
import { MemorySubjectSchema, type MemorySubject, type MemoryAction } from '@cowoo/shared'
import { z } from 'zod'
import {
  MemoryDraftSchema,
  MemoryPatchSchema,
  MemoryTargetSchema,
  MemoryEvidenceSchema,
  MemoryRevisionSchema
} from '@cowoo/shared'
// Internal commands include trusted provenance. Never parse a client body as a store command.
const proof = z.array(MemoryEvidenceSchema).max(20).default([])
const edit = MemoryRevisionSchema.omit({ operationId: true })
export const command = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    draft: MemoryDraftSchema,
    source: z.enum(['explicit', 'inferred', 'manual', 'distilled']),
    candidate: z.boolean().default(false),
    evidence: proof
  }),
  edit.extend({
    action: z.literal('update'),
    patch: MemoryPatchSchema.optional(),
    replacementKey: MemoryDraftSchema.shape.key,
    evidence: proof
  }),
  edit.extend({ action: z.enum(['grant', 'revoke']), target: MemoryTargetSchema }),
  edit.extend({ action: z.enum(['archive', 'restore', 'confirm', 'dismiss', 'forget']) })
])
export type MemoryCommand = z.input<typeof command>
export type MemoryWriter =
  | { role: 'desktop'; subject: MemorySubject }
  | { role: 'agent'; agentId: string; projectId: string }
  | { role: 'woo' }
  | { role: 'patrol' }
export function authorize(actor: MemoryWriter, action: MemoryAction): MemorySubject {
  if (actor.role === 'desktop') return MemorySubjectSchema.parse(actor.subject)
  if (action === 'grant' || action === 'revoke') throw new MemoryError('forbidden')
  if (actor.role === 'woo') return localOwner
  if (actor.role === 'patrol' && (action === 'create' || action === 'update')) return localOwner
  if (actor.role === 'agent') return { ownerType: 'agent', ownerId: actor.agentId }
  throw new MemoryError('forbidden')
}
