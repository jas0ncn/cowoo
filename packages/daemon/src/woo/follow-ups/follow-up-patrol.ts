import { randomUUID } from 'node:crypto'
import { computeNextCronRun } from '../../automations/cron-schedule.js'
import type { FollowUpItem, createFollowUpsReader } from './follow-up-adapters.js'
import {
  MAX_RUN_HISTORY,
  retainedPatrolReceipts,
  MAX_REPORTS_PER_REVIEW,
  emptyFollowUpState,
  type WorkChange,
  type WorkChangeReader,
  type FollowUpRange,
  type FollowUpReport,
  type FollowUpRunRecord,
  type FollowUpState,
  type FollowUpStateStorage
} from './follow-up-state.js'

const RETRY_BASE_MS = 5 * 60_000
const RETRY_MAX_MS = 60 * 60_000
const MAX_OPEN_REPORTS_PER_PROJECT = 10
const REPORT_DEDUPE_MS = 7 * 24 * 3_600_000
const BATCH_SIZE = 120
/** First check looks back over this many change records only; older history is not scanned. */
const FIRST_RUN_LOOKBACK = 1000
/** Reports from leads wake at most one run per interval so agents cannot wake Woo in a loop. */
const MIN_REPORT_RUN_INTERVAL_MS = 10 * 60_000

export interface PatrolSettings {
  readonly initiative?: import('@cowoo/shared').WooSettings['initiative']
  readonly enabled: boolean
  /** 5-field cron in local time; default `0 9 * * *`. */
  readonly schedule: string
}

export type { WorkChange, WorkChangeReader }

export interface PatrolReviewInput {
  readonly initiative?: PatrolSettings['initiative']
  readonly notificationId: string
  readonly range: FollowUpRange
  readonly now: number
  readonly dueItems: readonly FollowUpItem[]
  readonly changes: readonly WorkChange[]
  readonly reports: readonly FollowUpReport[]
  /** True the first time a key is claimed; false means it was already sent, so skip it. */
  claimAction(key: string): Promise<boolean>
  /** The item is not nagged again before this time. */
  setReplyDeadline(itemId: string, until: number): Promise<void>
}

export interface PatrolReviewer {
  review(input: PatrolReviewInput): Promise<{ summary: string }>
}

export interface FollowUpPatrolDeps {
  readonly storage: FollowUpStateStorage
  readonly settings: () => Promise<PatrolSettings>
  readonly readFollowUps: ReturnType<typeof createFollowUpsReader>
  readonly retainChecks?: (handled: FollowUpState['handledDue']) => FollowUpState['handledDue']
  /** Current database sequence upper bound; frozen at the start of a check. */
  readonly upperBound: () => number
  readonly changes: WorkChangeReader
  readonly observe?: (changes: readonly WorkChange[]) => void
  readonly reviewer: PatrolReviewer
  readonly isReportCurrent?: (report: FollowUpReport) => boolean
  readonly now: () => number
}

export interface PatrolStatus {
  readonly lastSuccessAt: number | null
  readonly checkedThrough: number
  readonly lastRun: FollowUpRunRecord | null
  readonly failure: FollowUpState['failure']
  readonly nextWakeAt: number | null
}

export class FollowUpPatrol {
  private chain: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: FollowUpPatrolDeps) {}

  history() {
    return this.serial(async () => (await this.load()).runs)
  }
  requestCheck() {
    return this.serial(async () => {
      const settings = await this.deps.settings()
      if (!settings.enabled) throw new Error('Daily review is disabled.')
      const state = await this.load()
      if (!state.pending)
        await this.deps.storage.save({
          ...state,
          pending: { after: state.checkedThrough, through: this.deps.upperBound() }
        })
      return { queued: true }
    })
  }

  /** Report from a project lead; idempotent by id and bounded per project so leads cannot flood Woo. */
  report(report: Omit<FollowUpReport, 'receivedAt'>): Promise<'accepted' | 'duplicate' | 'limit'> {
    return this.serial(async () => {
      const state = await this.load()
      const previous = state.reports[report.id]
      if (
        previous &&
        (!previous.handledAt || this.deps.now() - previous.handledAt < REPORT_DEDUPE_MS)
      )
        return 'duplicate'
      const open = Object.values(state.reports).filter(
        (r) =>
          !r.handledAt &&
          r.projectId === report.projectId &&
          this.deps.isReportCurrent?.(r) !== false
      )
      if (open.length >= MAX_OPEN_REPORTS_PER_PROJECT) return 'limit'
      // Handled reports are kept briefly as dedupe keys, then pruned.
      const kept = Object.entries(state.reports).filter(([, r]) =>
        r.handledAt
          ? this.deps.now() - r.handledAt < REPORT_DEDUPE_MS
          : this.deps.isReportCurrent?.(r) !== false
      )
      await this.deps.storage.save({
        ...state,
        reports: {
          ...Object.fromEntries(kept),
          [report.id]: { ...report, receivedAt: this.deps.now() }
        }
      })
      return 'accepted'
    })
  }

  /**
   * Earliest time a run is needed: daily slot, due items (from SQLite),
   * retry, or now when reports wait. Recomputed from SQLite + state, so restarts rebuild it.
   */
  nextWakeAt(): Promise<number | null> {
    return this.serial(async () => {
      const settings = await this.deps.settings()
      if (!settings.enabled) return null
      return this.computeWakeAt(settings, await this.load())
    })
  }

  private activityWake(settings: PatrolSettings, state: FollowUpState) {
    if (settings.initiative !== 'active' || this.deps.upperBound() <= state.checkedThrough)
      return Infinity
    return (state.checkedAt ?? state.enabledAt) + 30 * 60000
  }

  private async computeWakeAt(settings: PatrolSettings, state: FollowUpState): Promise<number> {
    const times = [
      this.activityWake(settings, state),
      computeNextCronRun(settings.schedule, state.checkedAt ?? state.enabledAt)
    ]
    if (state.failure) return state.failure.nextRetryAt
    if (state.learningRetry && this.deps.observe) times.push(state.learningRetry.retryAt)
    if (
      Object.values(state.reports).some(
        (r) => !r.handledAt && this.deps.isReportCurrent?.(r) !== false
      )
    ) {
      const lastRun = state.runs.at(-1)?.at ?? 0
      times.push(Math.max(this.deps.now(), lastRun + MIN_REPORT_RUN_INTERVAL_MS))
    }
    if (state.pending && !state.failure) times.push(this.deps.now())
    for (const i of await this.deps.readFollowUps(state.handledDue, state.replyDeadlines)) {
      if (i.dueAt !== null && i.dueKey && !state.handledDue[i.dueKey]) {
        times.push(Math.max(i.dueAt, state.replyDeadlines[i.id] ?? 0))
      }
    }
    return Math.min(...times)
  }

  /** Call from a timer or on resume; any number of missed slots merge into one run. */
  tick(): Promise<FollowUpRunRecord | null> {
    return this.serial(() => this.run())
  }

  status(): Promise<PatrolStatus> {
    return this.serial(async () => {
      const settings = await this.deps.settings()
      const state = await this.load()
      const lastOk = state.runs.findLast((r) => r.outcome !== 'failed')
      return {
        lastSuccessAt: lastOk?.at ?? null,
        checkedThrough: state.checkedThrough,
        lastRun: state.runs.at(-1) ?? null,
        failure: state.failure,
        nextWakeAt: settings.enabled ? await this.computeWakeAt(settings, state) : null
      }
    })
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.chain.then(fn, fn)
    this.chain = next.catch(() => undefined)
    return next
  }

  private async load(): Promise<FollowUpState> {
    const existing = await this.deps.storage.load()
    if (existing) return existing
    const fresh = emptyFollowUpState(this.deps.now())
    await this.deps.storage.save(fresh)
    return fresh
  }

  private async learn(range: FollowUpRange, changes?: readonly WorkChange[]) {
    if (!this.deps.observe) return undefined
    const through = Math.min(range.after + BATCH_SIZE, range.through)
    if (range.after === range.through) changes = []
    try {
      if (!changes) {
        const page = await this.deps.changes.readPage({ after: range.after, through })
        if (page.nextAfter <= range.after || page.nextAfter > through)
          throw Error('Invalid learning cursor')
        this.deps.observe(page.changes)
        if (page.nextAfter < range.through)
          return { after: page.nextAfter, through: range.through, retryAt: this.deps.now() }
      } else this.deps.observe(changes)
      return undefined
    } catch {
      return { ...range, retryAt: this.deps.now() + RETRY_BASE_MS }
    }
  }

  private async run(): Promise<FollowUpRunRecord | null> {
    const settings = await this.deps.settings()
    if (!settings.enabled) return null
    let state = await this.load()
    const now = this.deps.now()
    if (state.failure && state.failure.nextRetryAt > now) return null

    if (this.deps.observe && state.learningRetry && state.learningRetry.retryAt <= now) {
      state = { ...state, learningRetry: await this.learn(state.learningRetry) }
      await this.deps.storage.save(state)
    }
    let due = (await this.deps.readFollowUps(state.handledDue, state.replyDeadlines)).filter(
      (i) =>
        i.dueAt !== null &&
        i.dueAt <= now &&
        i.dueKey !== null &&
        !state.handledDue[i.dueKey] &&
        (state.replyDeadlines[i.id] ?? 0) <= now
    )
    let pendingReports = Object.values(state.reports).filter(
      (r) => !r.handledAt && this.deps.isReportCurrent?.(r) !== false
    )
    const reportsReady =
      pendingReports.length > 0 && now >= (state.runs.at(-1)?.at ?? 0) + MIN_REPORT_RUN_INTERVAL_MS
    const slotDue = computeNextCronRun(settings.schedule, state.checkedAt ?? state.enabledAt) <= now
    if (
      !slotDue &&
      now < this.activityWake(settings, state) &&
      !state.failure &&
      !state.pending &&
      due.length === 0 &&
      !reportsReady
    )
      return null

    // Reuse the frozen range after a failure so nothing falls between two ranges.
    const through = this.deps.upperBound()
    const after =
      state.checkedAt === null
        ? Math.max(state.checkedThrough, through - FIRST_RUN_LOOKBACK)
        : state.checkedThrough
    const pending = state.pending ?? { after, through }
    // A sequence identifies at most one change. Keep the high-water mark frozen across batches.
    const range = {
      after: pending.after,
      through: Math.min(pending.through, pending.after + BATCH_SIZE)
    }
    const batch = state.batch ?? {
      notificationId: randomUUID(),
      dueKeys: due.map((item) => item.dueKey!),
      reportIds: pendingReports.slice(0, MAX_REPORTS_PER_REVIEW).map((report) => report.id)
    }
    due = due.filter((item) => batch.dueKeys.includes(item.dueKey!))
    pendingReports = pendingReports.filter((report) => batch.reportIds.includes(report.id))
    await this.deps.storage.save({ ...state, pending, batch })

    try {
      const changes: WorkChange[] = []
      let cursor = range.after
      while (cursor < range.through) {
        const result = await this.deps.changes.readPage({ after: cursor, through: range.through })
        changes.push(...result.changes)
        if (
          result.nextAfter <= cursor ||
          result.nextAfter > range.through ||
          changes.length > BATCH_SIZE
        ) {
          throw new Error('Invalid work change page')
        }
        cursor = result.nextAfter
      }

      const actionKeys: string[] = []
      let record: FollowUpRunRecord
      if (changes.length === 0 && due.length === 0 && pendingReports.length === 0) {
        record = {
          at: now,
          range,
          outcome: 'skipped_no_work',
          reason: 'No changes, due items or reports',
          actionKeys
        }
      } else {
        const { summary } = await this.deps.reviewer.review({
          notificationId: batch.notificationId,
          range,
          now,
          initiative: settings.initiative,
          dueItems: due,
          changes,
          reports: pendingReports,
          claimAction: async (key) => {
            const s = await this.load()
            if (s.actions[key]) return false
            await this.deps.storage.save({
              ...s,
              actions: { ...s.actions, [key]: this.deps.now() }
            })
            actionKeys.push(key)
            return true
          },
          setReplyDeadline: async (itemId, until) => {
            const s = await this.load()
            await this.deps.storage.save({
              ...s,
              replyDeadlines: { ...s.replyDeadlines, [itemId]: until }
            })
          }
        })
        record = { at: now, range, outcome: 'completed', reason: summary, actionKeys }
      }

      // Progress moves only after actions and file writes are done.
      const latest = await this.load()
      const learningRetry = latest.learningRetry
        ? { ...latest.learningRetry, through: range.through }
        : await this.learn(range, changes)
      const handledDue = { ...latest.handledDue }
      for (const item of due) {
        const waiting = (latest.replyDeadlines[item.id] ?? 0) > now
        if (item.dueKey && !waiting) handledDue[item.dueKey] = now
      }
      const reports = { ...latest.reports }
      for (const r of pendingReports) reports[r.id] = { ...r, handledAt: now }
      await this.deps.storage.save({
        ...latest,
        learningRetry,
        checkedThrough: range.through,
        checkedAt: now,
        batch: undefined,
        pending:
          range.through < pending.through
            ? { after: range.through, through: pending.through }
            : null,
        failure: null,
        handledDue: this.deps.retainChecks?.(handledDue) ?? handledDue,
        ...retainedPatrolReceipts(latest, now),
        reports,
        runs: [...latest.runs, record].slice(-MAX_RUN_HISTORY)
      })
      return record
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const latest = await this.load()
      const attempts = (latest.failure?.attempts ?? 0) + 1
      const delay = Math.min(RETRY_BASE_MS * 2 ** (attempts - 1), RETRY_MAX_MS)
      const record: FollowUpRunRecord = {
        at: now,
        range,
        outcome: 'failed',
        reason: 'Run failed',
        actionKeys: [],
        error: message
      }
      await this.deps.storage.save({
        ...latest,
        failure: { attempts, nextRetryAt: this.deps.now() + delay, error: message },
        runs: [...latest.runs, record].slice(-MAX_RUN_HISTORY)
      })
      return record
    }
  }
}
