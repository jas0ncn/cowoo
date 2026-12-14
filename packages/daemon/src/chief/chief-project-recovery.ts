import type { CowooPaths } from '../paths/cowoo-paths.js'
import { FollowUpsStore } from './follow-ups-store.js'

export interface ChiefProjectAttempt {
  readonly requestId: string
  readonly operationKey: string
  readonly name: string
}

const directoryErrors: Record<string, string> = {
  EACCES: 'Write or traversal permission is denied.',
  EPERM: 'The operating system denied the directory operation.',
  EROFS: 'The filesystem is read-only.',
  ENOSPC: 'The filesystem is out of space.',
  EDQUOT: 'The filesystem quota was reached.',
  ENOENT: 'The configured directory or volume is unavailable.',
  ENODEV: 'The configured volume is unavailable.',
  EIO: 'The filesystem could not complete the operation.',
  ENOTDIR: 'A component of the configured path is not a directory.',
  EEXIST: 'A file already occupies the directory path.',
  ELOOP: 'The configured path contains an unresolved symbolic link.'
}

function followUpReference(attempt: ChiefProjectAttempt) {
  return `- Project creation reference: ${JSON.stringify({
    requestId: attempt.requestId,
    operationKey: attempt.operationKey
  })}`
}

function followUpEntry(attempt: ChiefProjectAttempt) {
  const name = attempt.name.replace(/[\r\n]+/g, ' ')
  const reference = followUpReference(attempt)
  return `## Create project: ${name}\n- Blocked: the default project directory is unavailable.\n- Next: Resume after the owner fixes the directory or changes the default in Settings → Chief Agent.\n${reference}\n`
}

export async function updateChiefProjectFollowUp(
  paths: CowooPaths,
  attempt: ChiefProjectAttempt,
  pending: boolean
): Promise<boolean> {
  const entry = followUpEntry(attempt)
  const reference = followUpReference(attempt)
  const store = new FollowUpsStore(paths)
  const chief = { kind: 'chief' } as const
  try {
    const { content } = await store.read(chief)
    if (!pending && !content.includes(entry)) return !content.includes(reference)
    if (pending && content.includes(reference)) return true
    let retained = false
    const result = await store.update(chief, (latest) => {
      if (pending)
        return latest.includes(reference) ? latest : `${latest}${latest ? '\n\n' : ''}${entry}`
      const next = latest.replace(`\n\n${entry}`, '').replace(entry, '')
      retained = next.includes(reference)
      return next
    })
    return result.status === 'saved' && !retained
  } catch {
    // The operation remains resumable even if the follow-up file cannot be written.
    return false
  }
}

export async function blockChiefProjectCreation(
  paths: CowooPaths,
  attempt: ChiefProjectAttempt,
  path: string,
  error: unknown
) {
  const code = (error as NodeJS.ErrnoException).code
  const reason = code && directoryErrors[code]
  if (!reason) throw error
  const followUpSaved = await updateChiefProjectFollowUp(paths, attempt, true)
  return {
    status: 'blocked' as const,
    ...attempt,
    path,
    reason,
    code,
    followUpSaved,
    recovery:
      'Tell the owner why creation is blocked. Ask them to repair the reported directory or choose a writable default in Settings → Chief Agent, then resume with the same name, operationKey and resumeRequestId set to this requestId.'
  }
}
