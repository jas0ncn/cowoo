export const MAX_HANDOFF_MESSAGE_CHARS = 8_192

function omissionMarker(omitted: number): string {
  return `\n[… ${omitted} characters omitted …]\n`
}

function truncateMiddle(
  text: string,
  limit: number
): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  const probe = omissionMarker(text.length)
  const available = Math.max(0, limit - probe.length)
  const head = Math.ceil(available / 2)
  const tail = available - head
  return {
    text: `${text.slice(0, head)}${omissionMarker(text.length - head - tail)}${tail > 0 ? text.slice(-tail) : ''}`,
    truncated: true
  }
}

function attachmentHints(raw: string | null): string {
  if (!raw || raw === '[]') return ''
  try {
    const parsed = JSON.parse(raw) as Array<{ id?: unknown; name?: unknown }>
    if (!Array.isArray(parsed) || parsed.length === 0) return ''
    const hints = parsed
      .map(
        (item) =>
          `${typeof item?.name === 'string' && item.name ? item.name : 'file'} (${typeof item?.id === 'string' && item.id ? item.id : '?'})`
      )
      .join(', ')
    return `\n[Attached files: ${hints}]`
  } catch {
    return ''
  }
}

export function formatHandoffMessageBody(
  content: string,
  attachmentsJson: string | null
): { readonly text: string; readonly truncated: boolean } {
  return truncateMiddle(`${content}${attachmentHints(attachmentsJson)}`, MAX_HANDOFF_MESSAGE_CHARS)
}
