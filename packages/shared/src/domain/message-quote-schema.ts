import { z } from 'zod'
export const DiscussionQuoteMetaSchema = z.object({
  discussionId: z.string().min(1),
  topic: z.string().min(1).max(200),
  fromAgentId: z.string().min(1),
  fromAgentName: z.string().min(1).max(120),
  toAgentId: z.string().min(1),
  toAgentName: z.string().min(1).max(120),
  createdAt: z.number().int(),
  archived: z.boolean().optional()
})
export type DiscussionQuoteMeta = z.infer<typeof DiscussionQuoteMetaSchema>

export const MessageQuoteSchema = z
  .object({
    source: z.enum(['thread', 'discussion']).optional(),
    scope: z.enum(['turn', 'message', 'selection']),
    sourceMessageId: z.string().min(1),
    discussion: DiscussionQuoteMetaSchema.optional(),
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
  .superRefine((quote, ctx) => {
    const isDiscussion = quote.source === 'discussion' || quote.discussion !== undefined
    if (!isDiscussion) return
    if (quote.source !== 'discussion' || !quote.discussion) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Discussion quotes require both source="discussion" and discussion metadata.'
      })
    }
    if (
      quote.scope === 'turn' ||
      quote.parts.length !== 1 ||
      quote.parts[0]?.messageId !== quote.sourceMessageId
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Discussion quotes must reference a single message with scope "message" or "selection".'
      })
    }
  })
export type MessageQuote = z.infer<typeof MessageQuoteSchema>
