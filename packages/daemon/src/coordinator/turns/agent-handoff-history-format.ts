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
    const parsed = JSON.parse(raw) as Array<{
      kind?: unknown
      id?: unknown
      name?: unknown
      path?: unknown
    }>
    if (!Array.isArray(parsed) || parsed.length === 0) return ''
    const hints = parsed
      .map((item) => {
        if (item?.kind === 'folder') {
          const name = typeof item.name === 'string' && item.name ? item.name : 'folder'
          const folderPath = typeof item.path === 'string' && item.path ? item.path : '?'
          return `${name}/ (${folderPath})`
        }
        return `${typeof item?.name === 'string' && item.name ? item.name : 'file'} (${typeof item?.id === 'string' && item.id ? item.id : '?'})`
      })
      .join(', ')
    const allFolders = parsed.every((item) => item?.kind === 'folder')
    const hasFolders = parsed.some((item) => item?.kind === 'folder')
    const label = allFolders ? 'Attached folders' : hasFolders ? 'Attachments' : 'Attached files'
    return `\n[${label}: ${hints}]`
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
