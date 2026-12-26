import { reportEvidence } from './report-evidence.js'
import { activeReportThread } from './follow-up-report.js'
import { MemoryStore } from '../../memory/memory-store.js'
import { CandidateObservations } from '../candidate-observations.js'
import { WooMemoryLearning } from '../woo-memory-learning.js'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { wooPrivateDir, type CowooPaths } from '../../paths/cowoo-paths.js'
import type { WooSettingsStore } from '../../settings/woo-settings-store.js'
import { getWooWorkReplacement, isWooWorkReportSuperseded } from '../woo-work-goals.js'
import type { PlanStore } from '../planner/plan-store.js'
import {
  retainScheduledChecks,
  createFollowUpsReader,
  createPatrolSettingsReader,
  createWorkChangeReader,
  readUpperBound
} from './follow-up-adapters.js'
import { FollowUpPatrol } from './follow-up-patrol.js'
import { createPatrolReviewer, type PatrolTurnRunner } from './follow-up-reviewer.js'
import { JsonFileFollowUpStateStorage, type FollowUpStateStorage } from './follow-up-state.js'

const MAX_TIMER_MS = 60 * 60_000
const MIN_TIMER_MS = 1_000
/** Wall-clock jumps (sleep) are detected by a coarse heartbeat, because long timers do not fire while asleep. */
const HEARTBEAT_MS = 5 * 60_000

export interface FollowUpServiceDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly settings: Pick<WooSettingsStore, 'get'>
  readonly followUps: PlanStore
  readonly runner: PatrolTurnRunner
  readonly now?: () => number
  readonly onMemoriesChanged?: () => void
  readonly observations?: CandidateObservations
  readonly storage?: FollowUpStateStorage
}

/** Owns the patrol's timers. start() runs one catch-up check; stop() cancels everything. */
export class FollowUpService {
  readonly patrol: FollowUpPatrol
  private timer: ReturnType<typeof setTimeout> | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private stopped = true
  private scheduleVersion = 0
  private readonly now: () => number

  constructor(deps: FollowUpServiceDeps) {
    this.now = deps.now ?? (() => Date.now())
    const isReportCurrent = ({
      wooRequestId,
      projectId,
      threadLink
    }: {
      wooRequestId?: string
      projectId: string
      threadLink: string
    }) =>
      (!wooRequestId || !getWooWorkReplacement(deps.db, wooRequestId)) &&
      activeReportThread(deps.db, projectId, threadLink)
    const store = new MemoryStore(deps.db, this.now, deps.onMemoriesChanged)
    const observations =
      deps.observations ??
      new CandidateObservations(
        deps.db,
        store,
        new WooMemoryLearning(deps.db, store, this.now),
        this.now
      )
    this.patrol = new FollowUpPatrol({
      storage:
        deps.storage ??
        new JsonFileFollowUpStateStorage(join(wooPrivateDir(deps.paths), 'follow-up-state.json')),
      settings: createPatrolSettingsReader(deps.settings),
      readFollowUps: createFollowUpsReader(deps.followUps),
      retainChecks: (handled) => retainScheduledChecks(deps.followUps, handled),
      upperBound: readUpperBound(deps.db),
      changes: createWorkChangeReader(deps.db),
      observe: (changes) => observations.review(changes),
      isReportCurrent,
      reviewer: createPatrolReviewer(
        deps.runner,
        (input) => {
          const reports = input.reports.filter(isReportCurrent)
          const changes = input.changes.filter(
            ({ ref }) => !isWooWorkReportSuperseded(deps.db, ref)
          )
          return {
            ...input,
            reports,
            changes,
            sources: reportEvidence(deps.db, reports),
            linked: deps.followUps.linkedTo(
              [...new Set([...changes, ...reports].map((x) => x.projectId))],
              input.now
            )
          }
        },
        (items) => {
          for (const due of items) {
            const item = deps.followUps.get(due.id)
            if (item.status !== 'active' && item.status !== 'waiting') continue
            const edited = item.revision !== due.revision
            // A concurrent metadata edit must neither replay this alert nor lose the next check.
            if (
              edited &&
              ((item.snoozedUntil ?? item.nextCheckAt) !== due.dueAt ||
                item.dueAt !== due.deadline ||
                item.projectId !== due.projectId ||
                item.threadId !== due.threadId ||
                item.agentId !== due.agentId ||
                item.dispatchId !== due.dispatchId)
            )
              continue
            deps.followUps.change(item.id, item.revision, 'reviewed', (plan) => {
              plan.snoozedUntil = null
              if (!edited) plan.lastCheckAt = this.now()
              plan.nextCheckAt = this.now() + 86400000
              return 'Scheduled the next review.'
            })
          }
        }
      ),
      now: this.now
    })
  }

  /** Daemon start and wake from sleep: merge anything missed into one run, then rebuild the timer. */
  start(): void {
    this.stopped = false
    this.heartbeat ??= setInterval(() => void this.runAndSchedule(), HEARTBEAT_MS)
    this.heartbeat.unref?.()
    void this.runAndSchedule()
  }

  /** Call after settings, scheduled items or reports change so the wake time is recomputed. */
  reschedule(): void {
    if (!this.stopped) void this.schedule()
  }

  stop(): void {
    this.stopped = true
    this.scheduleVersion++
    if (this.timer) clearTimeout(this.timer)
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.timer = this.heartbeat = null
  }

  async runAndSchedule(): Promise<void> {
    if (this.stopped) return
    // Outcomes live in patrol.status(); a thrown error must not stop future wakeups.
    await this.patrol.tick().catch(() => null)
    await this.schedule()
  }

  private async schedule(): Promise<void> {
    if (this.stopped) return
    const version = ++this.scheduleVersion
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const wake = await this.patrol.nextWakeAt().catch(() => null)
    if (wake === null || this.stopped || version !== this.scheduleVersion) return
    const delay = Math.min(Math.max(wake - this.now(), MIN_TIMER_MS), MAX_TIMER_MS)
    this.timer = setTimeout(() => void this.runAndSchedule(), delay)
    this.timer.unref?.()
  }
}
