const PARAGRAPH_BLOCK_PATTERN = /<p\b[^>]*>([\s\S]*?)<\/p>/gi

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _match
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _match
    })
    .replace(/&amp;/gi, '&')
}

function unwrapParagraphInner(inner: string): string {
  const normalized = inner
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href: string, label: string) => {
        const plainLabel = label.replace(/<[^>]+>/g, '').trim()
        return plainLabel && plainLabel !== href ? `[${plainLabel}](${href})` : href
      }
    )
    .replace(/<at\b[^>]*>([\s\S]*?)<\/at>/gi, '$1')
  return decodeHtmlEntities(normalized)
}

/**
 * Strictly unwraps Feishu rich-text `<p>...</p>` wrappers only when the entire string
 * consists exclusively of `<p>...</p>` blocks plus whitespace, leaving HTML discussions intact.
 */
export function unwrapParagraphWrappedText(input: string): string {
  if (!input || !/<p\b/i.test(input)) return input
  const paragraphs: string[] = []
  const remainder = input.replace(PARAGRAPH_BLOCK_PATTERN, (_match, inner: string) => {
    paragraphs.push(unwrapParagraphInner(inner))
    return ''
  })
  if (paragraphs.length === 0 || remainder.trim().length > 0) {
    return input
  }
  return paragraphs
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
