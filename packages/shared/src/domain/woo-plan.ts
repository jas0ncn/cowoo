import { z } from 'zod'

const time = z.number().int().min(0).max(253402300799999)
const id = z.string().trim().min(1).max(200)
export const WooPlanKind = z.enum(['follow_up', 'reminder', 'briefing'])
export const WooPlanStatus = z.enum(['active', 'waiting', 'paused', 'completed', 'cancelled'])
const editable = z.strictObject({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000),
  priority: z.enum(['normal', 'high', 'low']),
  dueAt: time.nullable(),
  nextCheckAt: time.nullable(),
  timeZone: z
    .string()
    .max(80)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions()
        return true
      } catch {
        return false
      }
    }, 'Use an IANA time zone.'),
  recurrence: z.enum(['daily', 'weekdays', 'weekly', 'monthly']).nullable(),
  advanceMinutes: z.number().int().min(0).max(43200),
  notifyPolicy: z.enum(['important', 'silent', 'always']),
  threadId: id.nullable(),
  agentId: id.nullable(),
  dispatchId: id.nullable(),
  projectId: id.nullable()
})
export const WooPlanFields = editable.extend({
  description: editable.shape.description.default(''),
  priority: editable.shape.priority.default('normal'),
  dueAt: editable.shape.dueAt.default(null),
  nextCheckAt: editable.shape.nextCheckAt.default(null),
  timeZone: editable.shape.timeZone.default(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
  recurrence: editable.shape.recurrence.default(null),
  advanceMinutes: editable.shape.advanceMinutes.default(0),
  notifyPolicy: editable.shape.notifyPolicy.default('important'),
  threadId: editable.shape.threadId.default(null),
  agentId: editable.shape.agentId.default(null),
  dispatchId: editable.shape.dispatchId.default(null),
  projectId: editable.shape.projectId.default(null)
})
export const WooPlanCreate = WooPlanFields.extend({ kind: WooPlanKind, operationKey: id })
export const WooPlanRef = z.strictObject({ id })
export const WooPlanRevision = WooPlanRef.extend({ revision: z.number().int().positive() })
export const WooPlanPatch = WooPlanRevision.extend({ changes: editable.partial() })
export const WooPlanAction = z.enum(['pause', 'resume', 'cancel', 'complete', 'snooze'])
export const WooPlanCommand = WooPlanRevision.extend({
  action: WooPlanAction,
  until: time.optional()
})
export const WooPlanSchema = WooPlanFields.extend({
  kind: WooPlanKind,
  id,
  revision: z.number().int().positive(),
  status: WooPlanStatus,
  source: z.enum(['owner', 'patrol', 'dispatch']),
  sourceMessageId: id.nullable(),
  createdAt: time,
  updatedAt: time,
  snoozedUntil: time.nullable(),
  lastCheckAt: time.nullable(),
  lastProgress: z.string().max(1000),
  lastInquiryAt: time.nullable(),
  anchorAt: time.nullable(),
  lastAdvanceAt: time.nullable()
})
export type WooPlan = z.infer<typeof WooPlanSchema>
export type WooPlanInput = z.infer<typeof WooPlanCreate>
export type WooPlanEdit = z.infer<typeof WooPlanPatch>
export type WooPlanTransition = z.infer<typeof WooPlanCommand>

export const WooPlanList = z.strictObject({
  status: WooPlanStatus.optional(),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(50).default(20)
})
export const WooPlanInputs = {
  list: WooPlanList,
  get: WooPlanRef,
  history: WooPlanRef,
  create: WooPlanCreate.omit({ kind: true }),
  update: WooPlanPatch,
  pause: WooPlanRevision,
  resume: WooPlanRevision,
  cancel: WooPlanRevision,
  complete: WooPlanRevision,
  snooze: WooPlanRevision.extend({ until: time })
}
export const WooPlanVerbs = [
  'list',
  'get',
  'history',
  'create',
  'update',
  'pause',
  'resume',
  'cancel',
  'complete',
  'snooze'
] as const
export type WooPlanVerb = (typeof WooPlanVerbs)[number]
export const WooPlanSnapshotSchema = z.object({
  today: z.object({ items: z.array(WooPlanSchema), more: z.boolean() }).optional(),
  items: z.array(WooPlanSchema),
  closed: z.array(WooPlanSchema),
  unread: z.array(z.string()),
  cards: z.array(
    z.object({ messageId: z.string(), planId: z.string(), delivered: z.boolean().optional() })
  ),
  nextOffset: z.number().nullable()
})
export type WooPlanSnapshot = z.infer<typeof WooPlanSnapshotSchema>
export const WooPlanHistorySchema = z.object({
  events: z.array(
    z.object({ action: z.string(), at: time, revision: z.number(), detail: z.string() })
  )
})
export type WooPlanHistory = z.infer<typeof WooPlanHistorySchema>
