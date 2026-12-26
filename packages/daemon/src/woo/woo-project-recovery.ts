import type { DatabaseSync } from 'node:sqlite'
import { WooPlanCreate } from '@cowoo/shared'
import { PlanStore } from './planner/plan-store.js'

export interface WooProjectAttempt {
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

export function updateWooProjectFollowUp(
  db: DatabaseSync,
  attempt: WooProjectAttempt,
  pending: boolean
) {
  const store = new PlanStore(db)
  try {
    const key = JSON.stringify(['dispatch', attempt.requestId, attempt.operationKey])
    const prior = db.prepare('SELECT id FROM woo_plans WHERE creation_key=?').get(key)
    if (!pending) {
      if (prior) {
        const item = store.get(String(prior.id))
        if (item.status === 'active')
          store.transition({ id: item.id, revision: item.revision, action: 'complete' })
      }
      return true
    }
    store.create(
      WooPlanCreate.parse({
        kind: 'follow_up',
        operationKey: attempt.operationKey,
        title: 'Create project: ' + attempt.name,
        description:
          'Resume after the owner fixes the default project directory. Operation: ' +
          attempt.operationKey,
        timeZone: 'UTC'
      }),
      'dispatch',
      attempt.requestId
    )
    return true
  } catch {
    return false
  }
}

export async function blockWooProjectCreation(
  db: DatabaseSync,
  attempt: WooProjectAttempt,
  path: string,
  error: unknown
) {
  const code = (error as NodeJS.ErrnoException).code
  const reason = code && directoryErrors[code]
  if (!reason) throw error
  const followUpSaved = updateWooProjectFollowUp(db, attempt, true)
  return {
    status: 'blocked' as const,
    ...attempt,
    path,
    reason,
    code,
    followUpSaved,
    recovery:
      'Tell the owner why creation is blocked. Ask them to repair the reported directory or choose a writable default in Settings → Woo Agent, then resume with the same name, operationKey and resumeRequestId set to this requestId.'
  }
}
