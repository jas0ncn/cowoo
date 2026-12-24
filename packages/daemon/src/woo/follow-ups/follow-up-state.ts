import { readFile } from 'node:fs/promises'
import { atomicWriteText } from '../profile-file-access.js'

/** Database sequence window of woo_work_changes: (after, through]. */
export interface FollowUpRange {
  readonly after: number
  readonly through: number
}

export const MAX_REPORTS_PER_REVIEW = 12

export interface FollowUpReport {
  readonly id: string
  readonly projectId: string
  readonly threadLink: string
  readonly facts: string
  readonly impact: string
  readonly wooRequestId?: string
  readonly receivedAt: number
}

export interface FollowUpRunRecord {
  readonly at: number
  readonly range: FollowUpRange
  readonly outcome: 'skipped_no_work' | 'completed' | 'failed'
  readonly reason: string
  readonly actionKeys: readonly string[]
  readonly error?: string
}

/** Only checkpoints and dedupe keys. Open items live in SQLite. */
export interface FollowUpState {
  readonly version: 1
  readonly enabledAt: number
  /** Sequence checkpoint: everything up to it was checked successfully. */
  readonly checkedThrough: number
  /** Wall-clock time of the last successful check; only used for scheduling. */
  readonly checkedAt: number | null
  /** Frozen range of an interrupted run; reused on retry so nothing falls between ranges. */
  readonly pending: FollowUpRange | null
  readonly learningRetry?: FollowUpRange & { retryAt: number }
  readonly batch?: { notificationId: string; dueKeys: string[]; reportIds: string[] }
  readonly failure: {
    readonly attempts: number
    readonly nextRetryAt: number
    readonly error: string
  } | null
  readonly reports: Readonly<Record<string, FollowUpReport & { readonly handledAt?: number }>>
  /** dueKey -> time handled. */
  readonly handledDue: Readonly<Record<string, number>>
  /** itemId -> reply deadline; the item is not nagged before it. */
  readonly replyDeadlines: Readonly<Record<string, number>>
  /** Sent actions (e.g. message receipts); never resent. */
  readonly actions: Readonly<Record<string, number>>
  readonly runs: readonly FollowUpRunRecord[]
}

export const MAX_RUN_HISTORY = 20

export function emptyFollowUpState(enabledAt: number): FollowUpState {
  return {
    version: 1,
    enabledAt,
    checkedThrough: 0,
    checkedAt: null,
    pending: null,
    failure: null,
    reports: {},
    handledDue: {},
    replyDeadlines: {},
    actions: {},
    runs: []
  }
}

export interface FollowUpStateStorage {
  load(): Promise<FollowUpState | null>
  save(state: FollowUpState): Promise<void>
}

export class InMemoryFollowUpStateStorage implements FollowUpStateStorage {
  private state: FollowUpState | null = null
  async load(): Promise<FollowUpState | null> {
    return this.state
  }
  async save(state: FollowUpState): Promise<void> {
    this.state = structuredClone(state)
  }
}

export class JsonFileFollowUpStateStorage implements FollowUpStateStorage {
  constructor(private readonly path: string) {}
  async load(): Promise<FollowUpState | null> {
    try {
      const parsed = JSON.parse(await readFile(this.path, 'utf8'), (key, value) => {
        if (key === 'reports' && value) {
          for (const report of Object.values(value) as Record<string, unknown>[]) {
            if ('chiefRequestId' in report) {
              report.wooRequestId ??= report.chiefRequestId
              delete report.chiefRequestId
            }
          }
        }
        return value
      }) as FollowUpState
      return parsed.version === 1 ? parsed : null
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }
  async save(state: FollowUpState): Promise<void> {
    await atomicWriteText(this.path, JSON.stringify(state))
  }
}

export interface WorkChange {
  /** Message, handoff or thread link: a stable reference for evidence. */
  readonly ref: string
  readonly projectId: string
  /** Source record as returned by the reader, for the reviewer to inspect. */
  readonly detail?: unknown
}

/** Incremental reader over woo_work_changes; pages by sequence within a frozen range. */
export interface WorkChangeReader {
  readPage(
    range: FollowUpRange
  ): Promise<{ changes: readonly WorkChange[]; nextAfter: number; done: boolean }>
}

// Old reviewed markers duplicate handledDue. Preserve receipts for externally visible actions.
export function retainedPatrolReceipts(latest: FollowUpState, now: number) {
  return {
    actions: Object.fromEntries(
      Object.entries(latest.actions).filter(([key]) => !key.startsWith('reviewed:'))
    ),
    replyDeadlines: Object.fromEntries(
      Object.entries(latest.replyDeadlines).filter(([, until]) => until > now)
    )
  }
}
