import { displayStructuredAgentMentions } from '@cowoo/shared'
import { escapeFeishuMarkdown } from './feishu-card-inline.js'
import {
  renderFeishuMarkdown,
  type FeishuCardElement,
  type FeishuMarkdownElement
} from './feishu-card-markdown.js'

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

function notation(content: string): FeishuMarkdownElement {
  return { tag: 'markdown', text_size: 'notation', content: escapeFeishuMarkdown(content) }
}

function serializeCard(
  options: FeishuCardBuildOptions,
  body: readonly FeishuCardElement[]
): string {
  const elements: FeishuCardElement[] = []
  if (options.desktopQuote) {
    elements.push(
      notation(`💻 From Desktop: ${displayStructuredAgentMentions(options.desktopQuote)}`)
    )
  }
  if (options.speakerFallbackName) {
    elements.push({
      tag: 'markdown',
      content: `**🤖 @${escapeFeishuMarkdown(options.speakerFallbackName)}**`
    })
  }
  elements.push(...body)
  if (!body.length && !options.speakerFallbackName) {
    elements.push({ tag: 'markdown', content: '...' })
  }
  if (options.footerNote) elements.push(notation(options.footerNote))

  return JSON.stringify({
    schema: '2.0',
    config: { update_multi: true, width_mode: 'fill' },
    body: { direction: 'vertical', elements },
    ...(options.headerTitle && {
      header: {
        title: { tag: 'plain_text', content: options.headerTitle },
        template: options.headerTemplate ?? 'blue'
      }
    })
  })
}

export function buildFeishuInteractiveCard(options: FeishuCardBuildOptions): string {
  return serializeCard(
    options,
    renderFeishuMarkdown(options.markdown).map(({ element }) => element)
  )
}

export function isCardWithinPatchAge(createdAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs - createdAtMs <= FEISHU_CARD_MAX_PATCH_AGE_MS
}

export function truncateDesktopPromptQuote(rawContent: string, maxChars = 140): string {
  const collapsed = displayStructuredAgentMentions(rawContent).replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxChars) return collapsed
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function serializedBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function fitMarkdownLines(element: FeishuMarkdownElement, maxBytes: number): string {
  let remaining = maxBytes - serializedBytes({ ...element, content: '' })
  const lines: string[] = []
  for (const line of element.content.split('\n')) {
    // JSON quotes are already counted in the empty element. Escaped newlines take two bytes.
    remaining -= serializedBytes(line) - 2 + (lines.length ? 2 : 0)
    if (remaining < 0) break
    lines.push(line)
  }
  return lines.join('\n').trimEnd()
}

export function fitFeishuCardContent(
  options: FeishuCardBuildOptions,
  maxBytes: number = FEISHU_CARD_MAX_BYTES
): FeishuCardFitResult {
  const blocks = renderFeishuMarkdown(options.markdown)
  const fullJson = serializeCard(
    options,
    blocks.map(({ element }) => element)
  )
  if (Buffer.byteLength(fullJson, 'utf8') <= maxBytes) {
    return { cardJson: fullJson, truncated: false, overflowMarkdown: null }
  }

  const attachmentNote = 'Full response attached as .md'
  const footerNote = options.footerNote
    ? `${options.footerNote} · ${attachmentNote}`
    : attachmentNote
  let chrome: FeishuCardBuildOptions = { ...options, footerNote }
  const ellipsis: FeishuMarkdownElement = { tag: 'markdown', content: '…' }
  let remaining = maxBytes - Buffer.byteLength(serializeCard(chrome, [ellipsis]), 'utf8')
  // If metadata alone exceeds the budget, prioritize the attachment notice over decoration.
  if (remaining < 0) {
    chrome = { markdown: options.markdown, footerNote: attachmentNote }
    remaining = maxBytes - Buffer.byteLength(serializeCard(chrome, [ellipsis]), 'utf8')
  }
  if (remaining < 0) {
    chrome = { markdown: options.markdown }
    remaining = maxBytes - Buffer.byteLength(serializeCard(chrome, [ellipsis]), 'utf8')
  }
  if (remaining < 0) throw new RangeError('Byte budget is too small for a Feishu card')

  const preview: FeishuCardElement[] = []
  for (const { element, canTrimLines } of blocks) {
    const bytes = serializedBytes(element) + 1
    if (bytes <= remaining) {
      preview.push(element)
      remaining -= bytes
      continue
    }
    if (canTrimLines && element.tag === 'markdown') {
      const content = fitMarkdownLines(element, remaining - 1)
      if (content) preview.push({ ...element, content })
    }
    // Headings, tables, and code blocks are atomic, so the preview ends before a partial block.
    break
  }

  return {
    cardJson: serializeCard(chrome, [...preview, ellipsis]),
    truncated: true,
    overflowMarkdown: options.markdown
  }
}
