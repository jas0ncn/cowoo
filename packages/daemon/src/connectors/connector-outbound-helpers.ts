import type { DatabaseSync } from 'node:sqlite'
import type { UnifiedAgentEvent } from '@cowoo/shared'

export function summarizeAgentStage(
  event: UnifiedAgentEvent,
  editedFilesCount: number
): { readonly label: string; readonly editedFilesCount: number } | null {
  switch (event.type) {
    case 'thinking_delta':
      return { label: 'Thinking…', editedFilesCount }
    case 'message_delta':
      return { label: 'Writing response…', editedFilesCount }
    case 'tool_start': {
      const lower = event.name.toLowerCase()
      if (/edit|write|patch|create_file/.test(lower)) {
        const nextCount = editedFilesCount + 1
        return {
          label: `Editing ${nextCount} ${nextCount === 1 ? 'file' : 'files'}…`,
          editedFilesCount: nextCount
        }
      }
      if (/read|grep|glob|find|search|ls|list/.test(lower)) {
        return { label: 'Reading files…', editedFilesCount }
      }
      if (/bash|shell|exec|command|terminal|run/.test(lower)) {
        return { label: 'Running command…', editedFilesCount }
      }
      return { label: `Running ${event.name}…`, editedFilesCount }
    }
    default:
      return null
  }
}

export function listModifiedFilesForMessage(db: DatabaseSync, messageId: string): string[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT file_path FROM git_change_attributions
       WHERE message_id = ? ORDER BY file_path ASC LIMIT 20`
    )
    .all(messageId) as Array<{ file_path: string }>
  return rows.map((row) => row.file_path)
}

export function formatFinalCardMarkdown(
  content: string,
  status: 'done' | 'aborted' | 'error',
  modifiedFiles: readonly string[]
): string {
  const parts: string[] = []
  const body = content.trim()
  if (body) {
    parts.push(body)
  } else if (status === 'aborted') {
    parts.push('_Stopped._')
  } else if (status === 'error') {
    parts.push('_Turn failed with an error._')
  }

  if (modifiedFiles.length > 0) {
    const fileLines = modifiedFiles.slice(0, 10).map((f) => `- \`${f}\``)
    if (modifiedFiles.length > 10) {
      fileLines.push(`- _+${modifiedFiles.length - 10} more files_`)
    }
    parts.push(`**Modified files (${modifiedFiles.length})**\n${fileLines.join('\n')}`)
  }

  return parts.join('\n\n') || '_Done._'
}

export function slugifyAttachmentName(title: string, messageId: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
  return `${slug || 'response'}-${messageId.slice(0, 8)}.md`
}
