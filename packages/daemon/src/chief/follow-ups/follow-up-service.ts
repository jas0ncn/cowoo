import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { chiefPrivateDir, type CowooPaths } from '../../paths/cowoo-paths.js'
import type { ChiefSettingsStore } from '../../settings/chief-settings-store.js'
import { getChiefWorkReplacement, isChiefWorkReportSuperseded } from '../chief-work-goals.js'
import type { FollowUpsStore } from '../follow-ups-store.js'
import {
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
  readonly settings: Pick<ChiefSettingsStore, 'get'>
  readonly followUps: Pick<FollowUpsStore, 'read'>
  readonly runner: PatrolTurnRunner
  readonly now?: () => number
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
    const isReportCurrent = ({ chiefRequestId }: { chiefRequestId?: string }) =>
      !chiefRequestId || !getChiefWorkReplacement(deps.db, chiefRequestId)
    this.patrol = new FollowUpPatrol({
      storage:
        deps.storage ??
        new JsonFileFollowUpStateStorage(join(chiefPrivateDir(deps.paths), 'follow-up-state.json')),
      settings: createPatrolSettingsReader(deps.settings),
      readFollowUps: createFollowUpsReader(deps.followUps),
      upperBound: readUpperBound(deps.db),
      changes: createWorkChangeReader(deps.db),
      isReportCurrent,
      reviewer: createPatrolReviewer(deps.runner, (input) => ({
        ...input,
        reports: input.reports.filter(isReportCurrent),
        changes: input.changes.filter(({ ref }) => !isChiefWorkReportSuperseded(deps.db, ref))
      })),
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

  /** Call after settings, FOLLOW_UPS.md or reports change so the wake time is recomputed. */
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
