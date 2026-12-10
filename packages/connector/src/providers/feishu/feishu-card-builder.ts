export const FEISHU_CARD_MAX_BYTES = 26_000
export const FEISHU_CARD_MAX_PATCH_AGE_MS = 13.5 * 86_400_000

export interface FeishuCardBuildOptions {
  readonly markdown: string
  readonly speakerFallbackName?: string
  readonly desktopQuote?: string
  readonly footerNote?: string
  readonly headerTitle?: string
  readonly headerTemplate?: 'blue' | 'orange' | 'green' | 'red' | 'grey'
}

export interface FeishuCardFitResult {
  readonly cardJson: string
  readonly truncated: boolean
  readonly overflowMarkdown: string | null
}

function serializeCard(options: FeishuCardBuildOptions): string {
  const elements: Array<Record<string, unknown>> = []

  if (options.desktopQuote) {
    elements.push({
      tag: 'note',
      elements: [
        {
          tag: 'plain_text',
          content: `💻 From Desktop: ${options.desktopQuote}`
        }
      ]
    })
  }

  const bodyLines: string[] = []
  if (options.speakerFallbackName) {
    bodyLines.push(`**🤖 @${options.speakerFallbackName}**`)
  }
  if (options.markdown.trim().length > 0) {
    bodyLines.push(options.markdown)
  }

  elements.push({
    tag: 'markdown',
    content: bodyLines.join('\n\n') || '...'
  })

  if (options.footerNote) {
    elements.push({
      tag: 'note',
      elements: [
        {
          tag: 'plain_text',
          content: options.footerNote
        }
      ]
    })
  }

  const card: Record<string, unknown> = {
    config: { wide_screen_mode: true },
    elements
  }

  if (options.headerTitle) {
    card.header = {
      title: {
        tag: 'plain_text',
        content: options.headerTitle
      },
      template: options.headerTemplate ?? 'blue'
    }
  }

  return JSON.stringify(card)
}

export function buildFeishuInteractiveCard(options: FeishuCardBuildOptions): string {
  return serializeCard(options)
}

export function isCardWithinPatchAge(createdAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs - createdAtMs <= FEISHU_CARD_MAX_PATCH_AGE_MS
}

export function truncateDesktopPromptQuote(rawContent: string, maxChars = 140): string {
  const collapsed = rawContent.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxChars) return collapsed
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

export function fitFeishuCardContent(
  options: FeishuCardBuildOptions,
  maxBytes: number = FEISHU_CARD_MAX_BYTES
): FeishuCardFitResult {
  const fullJson = serializeCard(options)
  if (Buffer.byteLength(fullJson, 'utf8') <= maxBytes) {
    return {
      cardJson: fullJson,
      truncated: false,
      overflowMarkdown: null
    }
  }

  const overflowFooter = options.footerNote
    ? `${options.footerNote} · Full response attached as .md`
    : 'Full response attached as .md'

  let low = 0
  let high = options.markdown.length
  let best = ''

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const slice = options.markdown.slice(0, mid).trimEnd()
    const candidateMarkdown = slice ? `${slice}\n\n…` : '…'
    const candidateJson = serializeCard({
      ...options,
      markdown: candidateMarkdown,
      footerNote: overflowFooter
    })
    if (Buffer.byteLength(candidateJson, 'utf8') <= maxBytes) {
      best = candidateMarkdown
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  // Prefer snapping back to the last newline if it keeps a meaningful prefix.
  const withoutEllipsis = best.endsWith('\n\n…') ? best.slice(0, -3) : best
  const lastNewline = withoutEllipsis.lastIndexOf('\n')
  const cleanBody =
    lastNewline > Math.floor(withoutEllipsis.length * 0.7)
      ? `${withoutEllipsis.slice(0, lastNewline).trimEnd()}\n\n…`
      : best || '…'

  const cardJson = serializeCard({
    ...options,
    markdown: cleanBody,
    footerNote: overflowFooter
  })

  return {
    cardJson,
    truncated: true,
    overflowMarkdown: options.markdown
  }
}
