export const USER_PROFILE_REMINDER_LINES = 40
export const USER_PROFILE_MAX_LINES = 60
export const USER_PROFILE_MAX_CHARS = 4000

export interface UserProfileMeasure {
  readonly lines: number
  readonly chars: number
  readonly overLimit: boolean
  readonly needsCompaction: boolean
  readonly reason: 'lines' | 'chars' | null
}

export function normalizeProfileText(content: string): string {
  return content.replace(/\r\n?/g, '\n')
}

// Single counting rule shared by editor, daemon and injection: LF-normalized, Unicode code points,
// a trailing newline does not add a line.
export function measureUserProfile(content: string): UserProfileMeasure {
  const text = normalizeProfileText(content)
  const body = text.endsWith('\n') ? text.slice(0, -1) : text
  const lines = text.length === 0 ? 0 : body.split('\n').length
  const chars = [...text].length
  const reason =
    lines > USER_PROFILE_MAX_LINES ? 'lines' : chars > USER_PROFILE_MAX_CHARS ? 'chars' : null
  return {
    lines,
    chars,
    overLimit: reason !== null,
    needsCompaction: lines >= USER_PROFILE_REMINDER_LINES,
    reason
  }
}
