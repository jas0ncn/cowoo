import { z } from 'zod'

export const NotificationTypeSchema = z.enum([
  'turn_completed',
  'approval_required',
  'question_asked',
  'handoff_confirmation',
  'turn_failed',
  'automation_finished'
])
export type NotificationType = z.infer<typeof NotificationTypeSchema>

export const NotificationDeliveryModeSchema = z.enum(['off', 'when_unfocused', 'always'])
export type NotificationDeliveryMode = z.infer<typeof NotificationDeliveryModeSchema>

export const NotificationTypeSettingsSchema = z.object({
  turnCompleted: NotificationDeliveryModeSchema.default('when_unfocused'),
  approvalRequired: NotificationDeliveryModeSchema.default('when_unfocused'),
  questionAsked: NotificationDeliveryModeSchema.default('when_unfocused'),
  handoffConfirmation: NotificationDeliveryModeSchema.default('when_unfocused'),
  turnFailed: NotificationDeliveryModeSchema.default('when_unfocused'),
  automationFinished: NotificationDeliveryModeSchema.default('when_unfocused')
})
export type NotificationTypeSettings = z.infer<typeof NotificationTypeSettingsSchema>

export const NotificationSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  sound: z.boolean().default(true),
  types: NotificationTypeSettingsSchema
})
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = NotificationSettingsSchema.parse(
  {
    enabled: true,
    sound: true,
    types: {}
  }
)

export const NotificationPermissionStatusSchema = z.enum([
  'granted',
  'denied',
  'undetermined',
  'unsupported'
])
export type NotificationPermissionStatus = z.infer<typeof NotificationPermissionStatusSchema>

export const DesktopNotificationPayloadSchema = z.object({
  dedupeKey: z.string().min(1),
  type: NotificationTypeSchema,
  title: z.string().min(1),
  body: z.string().min(1),
  sound: z.boolean(),
  projectId: z.string().min(1).nullable(),
  threadId: z.string().min(1).nullable(),
  automationId: z.string().min(1).nullable()
})
export type DesktopNotificationPayload = z.infer<typeof DesktopNotificationPayloadSchema>

export const NotificationClickSchema = z.object({
  projectId: z.string().min(1).nullable(),
  threadId: z.string().min(1).nullable(),
  automationId: z.string().min(1).nullable()
})
export type NotificationClick = z.infer<typeof NotificationClickSchema>
