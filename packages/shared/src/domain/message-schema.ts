import { z } from 'zod'
import {
  ArtifactSelectionRefSchema,
  type ArtifactSelectionRef
} from './artifact-selection-schema.js'
import { ScreenCaptureContextSchema } from './screen-snap-schema.js'
import { MessageOriginSchema } from './connector-schema.js'
import { DiffQuoteReferenceSchema, type DiffQuoteReference } from './git-diff-schema.js'
import { ThreadOriginSchema } from './thread-conversation.js'
import { DiscussionNoticeSchema } from './thread-discussion-schema.js'
import { TurnReasoningSchema } from './turn-reasoning-schema.js'

export const MessageSenderTypeSchema = z.enum(['user', 'agent', 'system'])
export type MessageSenderType = z.infer<typeof MessageSenderTypeSchema>

export const MessageStatusSchema = z.enum(['streaming', 'done', 'aborted', 'error'])
export type MessageStatus = z.infer<typeof MessageStatusSchema>

export const MessageStepSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    itemId: z.string().optional()
  }),
  z.object({
    kind: z.literal('thinking'),
    text: z.string(),
    timestamp: z.number().int()
  }),
  z.object({
    kind: z.literal('tool'),
    toolCallId: z.string(),
    name: z.string(),
    input: z.unknown().optional(),
    output: z.string().optional(),
    status: z.enum(['running', 'ok', 'error']),
    startedAt: z.number().int(),
    finishedAt: z.number().int().optional()
  })
])
export type MessageStep = z.infer<typeof MessageStepSchema>

export const TokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  // Tokens occupying the context window after the turn's last model call.
  contextTokens: z.number().int().nonnegative().optional(),
  // Engine-reported window size; overrides the model catalog when present.
  contextWindow: z.number().int().positive().optional()
})
export type TokenUsage = z.infer<typeof TokenUsageSchema>

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif'
] as const

export const MAX_ATTACHMENTS_PER_MESSAGE = 10
export const MAX_IMAGES_PER_MESSAGE = 8
export const MAX_IMAGE_ATTACHMENT_BYTES = 8 * 1024 * 1024
export const MAX_FILE_ATTACHMENT_BYTES = 20 * 1024 * 1024
export const MAX_TOTAL_ATTACHMENTS_BYTES = 50 * 1024 * 1024
export const MAX_FOLDER_ENTRY_COUNT = 1000
export const IGNORED_FOLDER_NOISE_NAMES = ['.DS_Store', 'Thumbs.db', 'desktop.ini'] as const

const IGNORED_FOLDER_NOISE_SET = new Set<string>(IGNORED_FOLDER_NOISE_NAMES)

export function isIgnoredFolderNoiseName(name: string): boolean {
  return IGNORED_FOLDER_NOISE_SET.has(name)
}

export function isAbsoluteLocalPath(value: string): boolean {
  if (!value || value.includes('\0')) return false
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) return false
  if (value.startsWith('/')) return true
  if (/^[A-Za-z]:[\\/]/.test(value)) return true
  if (/^\\\\[^\\]+\\[^\\]+/.test(value)) return true
  return false
}

export const MAX_INLINE_TEXT_FILE_BYTES = 32 * 1024
export const MAX_INLINE_TEXT_TOTAL_BYTES = 100 * 1024
export const LARGE_TEXT_PREVIEW_BYTES = 4 * 1024
export const MAX_PREVIEWABLE_TEXT_BYTES = 2 * 1024 * 1024

export const MessageImageMimeTypeSchema = z.enum(ALLOWED_IMAGE_MIME_TYPES)
export type MessageImageMimeType = z.infer<typeof MessageImageMimeTypeSchema>

export const MessageAttachmentKindSchema = z.enum(['image', 'file', 'folder'])
export type MessageAttachmentKind = z.infer<typeof MessageAttachmentKindSchema>

export const MessageImageAttachmentSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('image').default('image'),
  name: z.string().min(1),
  mimeType: MessageImageMimeTypeSchema,
  size: z.number().int().nonnegative()
})
export type MessageImageAttachment = z.infer<typeof MessageImageAttachmentSchema>

export const MessageFileAttachmentSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('file'),
  name: z.string().min(1),
  mimeType: z.string().min(1).max(160),
  size: z.number().int().nonnegative(),
  isText: z.boolean().optional(),
  // Present only when same-name files from different directories collide.
  sourceHint: z.string().min(1).max(120).optional()
})
export type MessageFileAttachment = z.infer<typeof MessageFileAttachmentSchema>

export const MessageFolderAttachmentSchema = z.object({
  id: z.string().min(1),
  kind: z.literal('folder'),
  name: z.string().min(1).max(255),
  path: z
    .string()
    .min(1)
    .max(4096)
    .refine(isAbsoluteLocalPath, 'Folder path must be a valid absolute local path'),
  entryCount: z.number().int().nonnegative().max(MAX_FOLDER_ENTRY_COUNT).optional(),
  entryCountTruncated: z.boolean().optional(),
  sourceHint: z.string().min(1).max(120).optional(),
  isSymlink: z.boolean().optional(),
  resolvedPath: z
    .string()
    .min(1)
    .max(4096)
    .refine(isAbsoluteLocalPath, 'Resolved path must be a valid absolute local path')
    .optional()
})
export type MessageFolderAttachment = z.infer<typeof MessageFolderAttachmentSchema>

export const MessageAttachmentSchema = z.union([
  MessageImageAttachmentSchema,
  MessageFileAttachmentSchema,
  MessageFolderAttachmentSchema
])
export type MessageAttachment = z.infer<typeof MessageAttachmentSchema>

export function isImageAttachment(
  attachment: MessageAttachment
): attachment is MessageImageAttachment {
  return attachment.kind === 'image' || attachment.kind === undefined
}

export function isFileAttachment(
  attachment: MessageAttachment
): attachment is MessageFileAttachment {
  return attachment.kind === 'file'
}

export function isFolderAttachment(
  attachment: MessageAttachment
): attachment is MessageFolderAttachment {
  return attachment.kind === 'folder'
}

export const ResumeFailureSchema = z.enum(['busy', 'failed'])

export const TurnActivitySchema = z.object({
  explored: z.number().int().nonnegative(),
  edits: z.number().int().nonnegative(),
  commands: z.number().int().nonnegative(),
  memoryUpdated: z.boolean(),
  memoryFailed: z.boolean(),
  other: z.number().int().nonnegative()
})
export type TurnActivity = z.infer<typeof TurnActivitySchema>

const MessageQuoteSchema = z.object({
  scope: z.enum(['turn', 'message', 'selection']),
  sourceMessageId: z.string().min(1),
  parts: z
    .array(
      z.object({
        messageId: z.string().min(1),
        text: z.string().min(1),
        offset: z.number().int().nonnegative().optional()
      })
    )
    .min(1)
})
export type MessageQuote = z.infer<typeof MessageQuoteSchema>

export const MessageReactionSchema = z.object({
  emoji: z.string().min(1),
  actorType: z.enum(['agent', 'user']),
  actorId: z.string().min(1)
})
export type MessageReaction = z.infer<typeof MessageReactionSchema>

export const AgentSwitchNoticeSchema = z.object({
  id: z.string().min(1),
  agentId: z.string().min(1),
  agentName: z.string().min(1),
  turnId: z.string().min(1),
  engineChanged: z.boolean(),
  modelChanged: z.boolean(),
  previousEngine: z.string().nullable().optional(),
  previousEngineName: z.string().nullable().optional(),
  nextEngine: z.string().nullable().optional(),
  nextEngineName: z.string().nullable().optional(),
  previousModel: z.string().nullable().optional(),
  previousModelName: z.string().nullable().optional(),
  nextModel: z.string().nullable().optional(),
  nextModelName: z.string().nullable().optional()
})
export type AgentSwitchNotice = z.infer<typeof AgentSwitchNoticeSchema>

export const MessageSchema = z.object({
  steerStatus: z.enum(['pending', 'uncertain', 'cancelled']).optional(),
  steeredMessageIds: z.array(z.string().min(1)).optional(),
  replyToMessageId: z.string().min(1).optional(),
  quote: MessageQuoteSchema.optional(),
  id: z.string().min(1),
  threadId: z.string().min(1),
  senderType: MessageSenderTypeSchema,
  senderAgentId: z.string().nullable(),
  targetAgentId: z.string().nullable(),
  recipientAgentIds: z.array(z.string().min(1)).optional(),
  content: z.string(),
  threadOrigin: ThreadOriginSchema.optional(),
  discussionNotice: DiscussionNoticeSchema.optional(),
  agentSwitchNotice: AgentSwitchNoticeSchema.optional(),
  turnModel: z.string().optional(),
  nativeTurnId: z.string().optional(),
  turnPending: z.boolean().optional(),
  turnAnchor: z.boolean().optional(),
  turnId: z.string().optional(),
  discussionId: z.string().min(1).optional(),
  activity: TurnActivitySchema.optional(),
  attachments: z.array(MessageAttachmentSchema).optional(),
  diffReferences: z.array(DiffQuoteReferenceSchema).optional(),
  artifactSelections: z.array(ArtifactSelectionRefSchema).max(20).optional(),
  screenContext: ScreenCaptureContextSchema.optional(),
  origin: MessageOriginSchema.optional(),
  steps: z.array(MessageStepSchema),
  status: MessageStatusSchema,
  canFork: z.boolean().optional(),
  resumeFailure: ResumeFailureSchema.optional(),
  usage: TokenUsageSchema.nullable(),
  createdAt: z.number().int(),
  completedAt: z.number().int().nullable()
})
export type Message = z.infer<typeof MessageSchema>

export const ThreadMessageCursorSchema = z
  .string()
  .regex(/^\d+:\d+$/)
  .transform((cursor) => cursor.split(':').map(Number))
  .pipe(z.tuple([z.number().int().nonnegative(), z.number().int().positive()]))
export type ThreadMessageCursor = z.infer<typeof ThreadMessageCursorSchema>

export const ThreadMessagesPageSchema = z.object({
  messages: z.array(MessageSchema),
  nextCursor: z.string().nullable().optional()
})
export type ThreadMessagesPage = z.infer<typeof ThreadMessagesPageSchema>

function isImageLikeAttachment(attachment: MessageAttachment): boolean {
  return isImageAttachment(attachment)
}

export const MessageBodyInputSchema = z.object({
  quote: MessageQuoteSchema.optional(),
  content: z.string().trim(),
  attachments: z.array(MessageAttachmentSchema).max(MAX_ATTACHMENTS_PER_MESSAGE).optional(),
  reasoning: TurnReasoningSchema.optional()
})

export function validateMessageBody(
  data: z.infer<typeof MessageBodyInputSchema> & {
    diffReferences?: readonly DiffQuoteReference[]
    artifactSelections?: readonly ArtifactSelectionRef[]
    screenContext?: z.infer<typeof ScreenCaptureContextSchema>
  },
  ctx: z.RefinementCtx
): void {
  const hasBody =
    Boolean(data.quote) ||
    Boolean(data.screenContext) ||
    data.content.length > 0 ||
    (data.attachments?.length ?? 0) > 0 ||
    (data.diffReferences?.length ?? 0) > 0 ||
    (data.artifactSelections?.length ?? 0) > 0
  if (!hasBody) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Message must contain text, an attachment, screen context, or a diff reference'
    })
    return
  }

  const attachments = data.attachments ?? []
  if (attachments.some((item) => !isFolderAttachment(item) && item.size === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Attachments must be larger than 0 bytes'
    })
  }

  const images = attachments.filter(isImageLikeAttachment)
  if (
    data.screenContext?.attachmentId &&
    !images.some(({ id }) => id === data.screenContext?.attachmentId)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['screenContext', 'attachmentId'],
      message: 'Screen context must reference an image attached to this message'
    })
  }
  if (images.length > MAX_IMAGES_PER_MESSAGE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `At most ${MAX_IMAGES_PER_MESSAGE} images are allowed per message`
    })
  }

  for (const attachment of attachments) {
    if (isFolderAttachment(attachment)) continue
    if (isImageLikeAttachment(attachment)) {
      if (attachment.size > MAX_IMAGE_ATTACHMENT_BYTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Image attachments cannot exceed 8 MB'
        })
      }
    } else if (attachment.size > MAX_FILE_ATTACHMENT_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'File attachments cannot exceed 20 MB'
      })
    }
  }

  const totalBytes = attachments.reduce(
    (sum, item) => sum + (isFolderAttachment(item) ? 0 : item.size),
    0
  )
  if (totalBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Total attachment size cannot exceed 50 MB'
    })
  }
}

export const SendMessageInputSchema = MessageBodyInputSchema.extend({
  targetAgentId: z.string().min(1),
  targetAgentIds: z.array(z.string().min(1)).max(12).optional(),
  reasoningByAgentId: z
    .record(z.string().min(1), TurnReasoningSchema)
    .refine((entries) => Object.keys(entries).length <= 12)
    .optional(),
  screenContext: ScreenCaptureContextSchema.optional(),
  diffReferences: z.array(DiffQuoteReferenceSchema).max(50).optional(),
  artifactSelections: z.array(ArtifactSelectionRefSchema).max(20).optional()
}).superRefine(validateMessageBody)
export type SendMessageInput = z.infer<typeof SendMessageInputSchema>

export const QueuedTurnItemSchema = z.object({
  published: z.boolean().optional(),
  id: z.string().min(1),
  threadId: z.string().min(1),
  targetAgentId: z.string().min(1),
  content: z.string(),
  reasoning: TurnReasoningSchema.optional(),
  attachments: z.array(MessageAttachmentSchema).optional(),
  createdAt: z.number().int()
})
export type QueuedTurnItem = z.infer<typeof QueuedTurnItemSchema>
