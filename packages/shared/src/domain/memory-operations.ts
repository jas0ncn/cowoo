import { z } from 'zod'
import { WorkHabitSchema } from './user-profile.js'
import {
  MemoryQuerySchema,
  MemoryRevisionSchema,
  MemoryLearnSchema,
  MemoryCorrectSchema,
  MemoryShareSchema,
  MemoryProfileUpdateSchema
} from './memory.js'

const page = MemoryQuerySchema.pick({ limit: true, offset: true })
const byId = MemoryRevisionSchema.pick({ id: true })
const empty = z.strictObject({})
export const ObserveUserSchema = z.strictObject({ habit: WorkHabitSchema })
export const MEMORY_OPERATIONS = [
  [
    'memory.observe-user',
    'POST',
    '/api/memories/observe-user',
    ObserveUserSchema,
    'agent',
    'Suggest a supported work habit from this local owner request. Send only the habit key.'
  ],
  ['memory.list', 'GET', '/api/memories', page, 'both', 'List visible memories.'],
  [
    'memory.search',
    'GET',
    '/api/memories/search',
    page.extend({ query: MemoryQuerySchema.shape.query.unwrap() }),
    'both',
    'Search visible memories.'
  ],
  ['memory.get', 'GET', '/api/memories/:id', byId, 'both', 'Read one visible memory.'],
  [
    'memory.explain',
    'GET',
    '/api/memories/:id/evidence',
    byId,
    'both',
    'Inspect evidence for owned knowledge.'
  ],
  [
    'memory.learn',
    'POST',
    '/api/memories',
    MemoryLearnSchema,
    'both',
    'Record supported knowledge or propose a candidate.'
  ],
  [
    'memory.correct',
    'POST',
    '/api/memories/:id/correct',
    MemoryCorrectSchema,
    'both',
    'Correct owned knowledge at a revision.'
  ],
  [
    'memory.forget',
    'POST',
    '/api/memories/:id/forget',
    MemoryRevisionSchema,
    'both',
    'Forget owned knowledge at a revision.'
  ],
  [
    'memory.share',
    'POST',
    '/api/memories/:id/share',
    MemoryShareSchema,
    'both',
    'Propose sharing for owner approval.'
  ],
  [
    'memory.candidates',
    'GET',
    '/api/memories/candidates',
    page,
    'owner',
    'List corroborated suggestions.'
  ],
  [
    'memory.confirm',
    'POST',
    '/api/memories/:id/confirm',
    MemoryRevisionSchema,
    'desktop',
    'Confirm a candidate.'
  ],
  [
    'memory.dismiss',
    'POST',
    '/api/memories/:id/dismiss',
    MemoryRevisionSchema,
    'desktop',
    'Dismiss a candidate.'
  ],
  [
    'memory.unshare',
    'POST',
    '/api/memories/:id/unshare',
    MemoryShareSchema,
    'desktop',
    'Revoke a grant.'
  ],
  ['profile.get', 'GET', '/api/profile', empty, 'owner', 'Read private Woo preferences.'],
  [
    'profile.update',
    'PUT',
    '/api/profile',
    MemoryProfileUpdateSchema,
    'woo',
    'Apply a verified owner correction.'
  ]
] as const
export type MemoryCapability = (typeof MEMORY_OPERATIONS)[number][0]
export const MemoryAgentEditSchema = z.strictObject({
  key: MemoryRevisionSchema.shape.id,
  content: z.string().max(1000000),
  expectedRevision: MemoryRevisionSchema.shape.revision.nullable()
})
