import { z } from 'zod'
import { AgentScopeSchema, AvatarAppearanceSchema } from './agent-schema.js'

export const ScreenCaptureModeSchema = z.enum(['element', 'window', 'region'])
export const ScreenSnapLongCaptureMetadataSchema = z.object({
  screens: z.number().int().positive().max(30),
  frameCount: z.number().int().positive().max(30)
})
export const MAX_SCREEN_SNAP_LONG_IMAGE_BYTES = 7.5 * 1024 * 1024

export const ScreenCaptureContextSchema = z.object({
  mode: ScreenCaptureModeSchema,
  appName: z.string().trim().min(1).max(120),
  bundleId: z.string().trim().min(1).max(200).optional(),
  windowTitle: z.string().trim().max(240).optional(),
  elementRole: z.string().trim().max(80).optional(),
  elementLabel: z.string().trim().max(160).optional(),
  visibleText: z
    .string()
    .max(4096)
    .refine((value) => new TextEncoder().encode(value).length <= 4096)
    .optional(),
  redactedSensitive: z.boolean().optional(),
  bounds: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  scrollCapture: ScreenSnapLongCaptureMetadataSchema.optional(),
  attachmentId: z.string().min(1).optional()
})
export type ScreenCaptureContext = z.infer<typeof ScreenCaptureContextSchema>

export const ScreenSnapDefaultTargetSchema = z.object({
  kind: z.literal('agent'),
  projectId: z.string().min(1),
  agentId: z.string().min(1)
})
export const ScreenSnapTargetSchema = z.discriminatedUnion('kind', [
  ScreenSnapDefaultTargetSchema,
  ScreenSnapDefaultTargetSchema.extend({ kind: z.literal('thread'), threadId: z.string().min(1) })
])
export type ScreenSnapTarget = z.infer<typeof ScreenSnapTargetSchema>
export const DEFAULT_SCREEN_SNAP_SHORTCUT = 'Alt+Space'
export const ScreenSnapSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  shortcut: z.string().trim().min(1).max(100).default(DEFAULT_SCREEN_SNAP_SHORTCUT),
  defaultTarget: ScreenSnapDefaultTargetSchema.nullable().default(null),
  lastTarget: ScreenSnapTargetSchema.nullable().default(null),
  dismissedAccessibilityBanner: z.boolean().default(false),
  introSeen: z.boolean().default(false),
  everUsed: z.boolean().default(false)
})
export type ScreenSnapSettings = z.infer<typeof ScreenSnapSettingsSchema>
export const ScreenSnapShortcutStatusSchema = z.enum([
  'registered',
  'conflict',
  'disabled',
  'invalid'
])
export type ScreenSnapShortcutStatus = z.infer<typeof ScreenSnapShortcutStatusSchema>

export const ScreenSnapPermissionsSchema = z.object({
  accessibility: z.boolean(),
  screenRecording: z.boolean(),
  screenRecordingRequiresRestart: z.boolean(),
  platformSupported: z.boolean()
})
export type ScreenSnapPermissions = z.infer<typeof ScreenSnapPermissionsSchema>
export const TccPermissionKindSchema = z.enum([
  'accessibility',
  'screen-capture',
  'full-disk-access'
])
export type TccPermissionKind = z.infer<typeof TccPermissionKindSchema>

export const ScreenSnapPointSchema = z.object({ x: z.number().finite(), y: z.number().finite() })
export const ScreenSnapRectSchema = ScreenSnapPointSchema.extend({
  width: z.number().finite().positive(),
  height: z.number().finite().positive()
})
export type ScreenSnapRect = z.infer<typeof ScreenSnapRectSchema>
export const ScreenSnapCandidateSchema = ScreenCaptureContextSchema.omit({
  bounds: true,
  attachmentId: true,
  visibleText: true,
  redactedSensitive: true,
  scrollCapture: true
}).extend({
  rect: ScreenSnapRectSchema,
  visualFingerprint: z.string().length(44).optional(),
  windowId: z.number().int().positive().optional(),
  pid: z.number().int().positive().optional()
})
export type ScreenSnapCandidate = z.infer<typeof ScreenSnapCandidateSchema>

export const ScreenSnapStagedCaptureSchema = z.object({
  id: z.string(),
  context: ScreenCaptureContextSchema,
  hasImage: z.boolean()
})
export type ScreenSnapStagedCapture = z.infer<typeof ScreenSnapStagedCaptureSchema>
export const ScreenSnapReplyStatusSchema = z.enum(['waiting', 'working', 'unread', 'read'])
export type ScreenSnapReplyStatus = z.infer<typeof ScreenSnapReplyStatusSchema>
export function deriveScreenSnapReplyStatus(
  waiting: boolean,
  working: boolean,
  unreadCount: number
): ScreenSnapReplyStatus {
  if (waiting) return 'waiting'
  if (working) return 'working'
  return unreadCount > 0 ? 'unread' : 'read'
}
export const ScreenSnapRecentSessionSchema = z.object({
  threadId: z.string().min(1),
  projectId: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1),
  agentScope: AgentScopeSchema,
  avatar: AvatarAppearanceSchema.optional(),
  directAgentId: z.string().min(1).optional(),
  previewText: z.string().max(120).optional(),
  status: ScreenSnapReplyStatusSchema,
  unreadCount: z.number().int().nonnegative(),
  startedAt: z.number().int().positive().optional(),
  updatedAt: z.number().int().positive()
})
export type ScreenSnapRecentSession = z.infer<typeof ScreenSnapRecentSessionSchema>
export function isRecentScreenSnapReply(session: ScreenSnapRecentSession, now = Date.now()) {
  return now - session.updatedAt <= 30 * 60_000
}

export const ScreenSnapActivitySchema = ScreenSnapRecentSessionSchema.pick({
  threadId: true,
  previewText: true,
  status: true,
  unreadCount: true
})
export type ScreenSnapActivity = z.infer<typeof ScreenSnapActivitySchema>
const marqueeTarget = {
  rect: ScreenSnapRectSchema,
  targetAppName: z.string().min(1).max(120),
  targetWindowId: z.number().int().positive().optional(),
  targetPid: z.number().int().positive().optional()
}
export const ScreenSnapScrollProgressSchema = ScreenSnapLongCaptureMetadataSchema.extend({
  stitchedHeightPx: z.number().int().positive().max(12_000),
  stopReason: z.enum(['maxHeight', 'maxBytes', 'windowChanged']).nullable().default(null),
  idleHint: z.boolean().default(false),
  alignmentPending: z.boolean().optional()
})
export const ScreenSnapScrollPreviewSchema = z.object({
  width: z.number().int().positive().max(448),
  height: z.number().int().positive().max(1280),
  jpeg: z.string().max(131_072).startsWith('/9j/').base64()
})
export type ScreenSnapScrollPreview = z.infer<typeof ScreenSnapScrollPreviewSchema> & {
  panel?: ScreenSnapRect
}
export const ScreenSnapScrollSampleSchema = ScreenSnapScrollProgressSchema.extend({
  preview: ScreenSnapScrollPreviewSchema.optional().catch(undefined)
})
export type ScreenSnapScrollSample = z.infer<typeof ScreenSnapScrollSampleSchema>
export const ScreenSnapScrollPendingSchema = z.object({ progress: ScreenSnapScrollProgressSchema })
export const ScreenSnapLongImageSchema = ScreenSnapLongCaptureMetadataSchema.extend({
  mimeType: z.enum(['image/png', 'image/jpeg']),
  image: z.string().max(Math.ceil(MAX_SCREEN_SNAP_LONG_IMAGE_BYTES / 3) * 4),
  width: z.number().int().positive().max(1600),
  height: z.number().int().positive().max(12_000)
})
export const ScreenSnapMarqueeStateSchema = z.discriminatedUnion('phase', [
  z.object({ phase: z.literal('drawing') }),
  z.object({ phase: z.literal('adjusting'), ...marqueeTarget }),
  ScreenSnapScrollProgressSchema.extend({ phase: z.literal('scrolling'), ...marqueeTarget })
])
export type ScreenSnapMarqueeState = z.infer<typeof ScreenSnapMarqueeStateSchema>
export type ScreenSnapScrollProgress = z.infer<typeof ScreenSnapScrollProgressSchema>

export const ScreenSnapSessionStateSchema = z.object({
  mode: z.enum(['idle', 'picking', 'locked', 'chatting', 'repicking']),
  stage: ScreenSnapStagedCaptureSchema.nullable(),
  selection: ScreenSnapCandidateSchema.nullable(),
  overlayBounds: ScreenSnapRectSchema.nullable(),
  initialPoint: ScreenSnapPointSchema.nullable().default(null),
  permissions: ScreenSnapPermissionsSchema,
  marqueeState: ScreenSnapMarqueeStateSchema.nullable().default(null),
  scrollCaptureSupported: z.boolean().default(false),
  busy: z.boolean(),
  submitting: z.number().int().positive().nullable(),
  pointerOverSelf: z.boolean().default(false),
  recentSessions: z.array(ScreenSnapRecentSessionSchema).max(3).default([]),
  recallSequence: z.number().int().nonnegative().default(0),
  activeReplyId: z.string().nullable().default(null),
  issue: z.enum(['targetGone', 'captureFailed']).nullable()
})
export type ScreenSnapSessionState = z.infer<typeof ScreenSnapSessionStateSchema>

export const TccGuideStateSchema = z.object({
  kind: TccPermissionKindSchema,
  appName: z.string(),
  appIcon: z.string().nullable(),
  granted: z.boolean(),
  restart: z.boolean(),
  canRelaunch: z.boolean(),
  canContinue: z.boolean(),
  canCapture: z.boolean()
})
export type TccGuideState = z.infer<typeof TccGuideStateSchema>

export const ScreenSnapLockSchema = z.object({
  sample: z.number().int().positive().optional(),
  depth: z.number().int().min(0).max(7).optional(),
  region: ScreenSnapRectSchema.optional(),
  point: ScreenSnapPointSchema.optional(),
  start: ScreenSnapPointSchema.optional()
})
export const ScreenSnapFocusSchema = z.object({
  projectId: z.string().min(1).optional(),
  threadId: z.string().min(1).optional(),
  directAgentId: z.string().min(1).optional()
})
export type ScreenSnapFocus = z.infer<typeof ScreenSnapFocusSchema>
export const ScreenSnapReadSchema = z.object({
  threadId: z.string().min(1),
  at: z.number().int().positive(),
  messageId: z.string().min(1)
})
export const ScreenSnapSettingsPatchSchema = z.object({
  enabled: ScreenSnapSettingsSchema.shape.enabled.removeDefault().optional(),
  shortcut: ScreenSnapSettingsSchema.shape.shortcut.removeDefault().optional(),
  defaultTarget: ScreenSnapSettingsSchema.shape.defaultTarget.removeDefault().optional(),
  lastTarget: ScreenSnapSettingsSchema.shape.lastTarget.removeDefault().optional(),
  introSeen: ScreenSnapSettingsSchema.shape.introSeen.removeDefault().optional(),
  everUsed: ScreenSnapSettingsSchema.shape.everUsed.removeDefault().optional(),
  dismissedAccessibilityBanner: ScreenSnapSettingsSchema.shape.dismissedAccessibilityBanner
    .removeDefault()
    .optional()
})
export const ScreenSnapSubmitResultSchema = z.object({
  id: z.number().int().positive(),
  sent: z.boolean(),
  target: ScreenSnapFocusSchema.optional()
})
export const ScreenSnapMarqueeRectInputSchema = z.object({
  rect: ScreenSnapRectSchema,
  start: ScreenSnapPointSchema.optional()
})
export const ScreenSnapScrollHoverInputSchema = z.object({
  hover: z.boolean(),
  rect: ScreenSnapRectSchema.optional()
})
export const ScreenSnapAuxInputSchema = z.object({
  boolean: z.boolean(),
  windowHeight: z.number().int().min(1).max(1200),
  id: z.uuid()
})
export const TccGuideOpenSchema = z.object({
  kind: TccPermissionKindSchema,
  fromPicker: z.boolean().default(false)
})
export const ScreenSnapWindowOrderSchema = z.object({
  onScreen: z.boolean(),
  desktopWindowId: z.number().int().positive().optional(),
  topExternalBehindPid: z.number().int().positive().optional()
})
export const ScreenSnapHitResultSchema = z.object({
  unavailable: z.boolean().optional(),
  blockedSelf: z.boolean().default(false),
  defaultIndex: z.number().int().min(0).max(7).optional(),
  scores: z.array(z.number().int().nonnegative()).max(8).optional(),
  refine: z.boolean().optional(),
  candidates: z.array(ScreenSnapCandidateSchema).max(8)
})
export const ScreenSnapImageResultSchema = z.object({
  mimeType: z.enum(['image/png', 'image/jpeg']),
  image: z.string().max(Math.ceil((4 * 1024 * 1024) / 3) * 4)
})
export const ScreenSnapExtractResultSchema = ScreenCaptureContextSchema.pick({
  redactedSensitive: true,
  elementLabel: true,
  visibleText: true
}).extend({
  targetGone: z.boolean().optional(),
  capture: ScreenSnapImageResultSchema.optional()
})
export const ScreenSnapIconResultSchema = z.object({ image: z.string().max(700_000) })
