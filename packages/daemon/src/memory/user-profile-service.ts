import type { DatabaseSync } from 'node:sqlite'
import type {
  UserProfileHistory,
  UserProfileProgress,
  UserProfileRevision,
  UserProfileView
} from '@cowoo/shared'
import { WooLetterWriter } from './woo-letter.js'
import { globalHabitLines } from './work-habits.js'
import { wooPreferences } from '../woo/woo-preferences.js'
import type { MemoryMutation } from './memory-store.js'
import {
  advanceProfileReference,
  clearUserProfileDirty,
  markUserProfileDirty,
  markUserProfileFailure,
  markUserProfileForce,
  readEffectiveUserProfile,
  readUserProfileRow,
  readUserProfileView,
  reconcileUserProfileSources,
  syncStructuredUserProfile,
  userProfileDueAt,
  writeGeneratedUserProfile
} from './user-profile-store.js'
import {
  scrubForgottenProfileHistory,
  readUserProfileHistory,
  readUserProfileRevision
} from './user-profile-history.js'
import {
  USER_PROFILE_DEBOUNCE_MS,
  USER_PROFILE_MAINTENANCE_MS,
  parseUserProfileManifest
} from './user-profile-renderer.js'
import { UserProfileDistillError } from './user-profile-output.js'
import { distillUserProfile } from './user-profile-orchestrator.js'
import { profileInputSnapshot } from './user-profile-sources.js'
import type { EffectiveUserProfile } from './user-profile-store.js'

export type ProfileReviewModel = (prompt: string, signal: AbortSignal) => Promise<unknown>

export interface UserProfileServiceOptions {
  readonly db: DatabaseSync
  readonly memories: { epoch(): number }
  readonly model: () => ProfileReviewModel | undefined
  readonly now?: () => number
  readonly debounceMs?: number
  readonly maintenanceMs?: number
  readonly changed?: () => void
}

function errorCode(error: unknown): string {
  if (error instanceof UserProfileDistillError) return error.code
  return 'model_failed'
}

export class UserProfileService {
  readonly letter = new WooLetterWriter()
  private readonly db: DatabaseSync
  private readonly memories: { epoch(): number }
  private readonly now: () => number
  private readonly debounceMs: number
  private readonly maintenanceMs: number
  private readonly changed?: () => void
  private modelProvider: () => ProfileReviewModel | undefined
  private maintenanceAt?: number
  private running = false
  private stopped = true
  private failures = 0
  private runningSince: number | null = null
  private progress: UserProfileProgress | null = null
  private timer?: ReturnType<typeof setTimeout>
  private controller?: AbortController
  private activeSources?: Set<string>

  constructor(options: UserProfileServiceOptions) {
    this.db = options.db
    this.memories = options.memories
    this.now = options.now ?? Date.now
    this.debounceMs = options.debounceMs ?? USER_PROFILE_DEBOUNCE_MS
    this.maintenanceMs = options.maintenanceMs ?? USER_PROFILE_MAINTENANCE_MS
    this.changed = options.changed
    this.modelProvider = options.model
  }

  setModel(provider: () => ProfileReviewModel | undefined): void {
    this.modelProvider = provider
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    scrubForgottenProfileHistory(this.db)
    this.bootstrap()
    this.schedule()
  }

  stop(): void {
    this.letter.clear()
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.controller?.abort()
  }

  view(): UserProfileView {
    const now = this.now()
    if (reconcileUserProfileSources(this.db, now)) this.schedule()
    return readUserProfileView(this.db, now, {
      running: this.running,
      debounceMs: this.debounceMs,
      runningSince: this.runningSince,
      progress: this.progress
    })
  }

  history(limit?: number): UserProfileHistory {
    return readUserProfileHistory(this.db, limit)
  }

  revision(revision: number): UserProfileRevision | null {
    return readUserProfileRevision(this.db, revision)
  }

  effective(now = this.now()): EffectiveUserProfile | null {
    return readEffectiveUserProfile(this.db, now)
  }

  refreshNow(): UserProfileView {
    markUserProfileForce(this.db, this.now())
    this.schedule()
    return this.view()
  }

  syncStructuredPreferences(): void {
    this.letter.clear()
    syncStructuredUserProfile(this.db, this.now())
  }

  onMemoryMutation(mutation: MemoryMutation): void {
    const { action, record } = mutation
    if (record.ownerType !== 'user' || record.ownerId !== 'local') return
    if (record.projectId !== undefined) return
    if (action === 'forget' || action === 'archive' || action === 'update') this.letter.clear()
    // Stop before another batch can send withdrawn evidence to the model.
    if (
      (action === 'forget' || action === 'archive' || action === 'update') &&
      this.activeSources?.has(record.id)
    ) {
      this.controller?.abort()
    }
    if (action === 'forget') scrubForgottenProfileHistory(this.db, record.id)
    const now = this.now()
    if (action === 'grant' || action === 'revoke' || action === 'update')
      advanceProfileReference(this.db, record.id, now)
    if (action === 'grant' || action === 'revoke') return
    if (action === 'create' || action === 'confirm' || action === 'restore') {
      if (record.status !== 'active') return
      markUserProfileDirty(this.db, now)
      this.schedule()
      return
    }
    if (action === 'update' && record.status !== 'active') return
    if (reconcileUserProfileSources(this.db, now)) this.schedule()
    else if (action === 'update') {
      markUserProfileDirty(this.db, now)
      this.schedule()
    }
  }

  private bootstrap(): void {
    const now = this.now()
    reconcileUserProfileSources(this.db, now)
    const row = readUserProfileRow(this.db)
    const snapshot = profileInputSnapshot(this.db, now)
    if (!row.inputHash && row.nextAttemptAt === null && snapshot.memories.length > 0) {
      markUserProfileForce(this.db, now)
    } else if (!row.markdown.trim() && snapshot.memories.length === 0) {
      syncStructuredUserProfile(this.db, now)
    }
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    if (this.stopped || this.running) return
    const now = this.now()
    const row = readUserProfileRow(this.db)
    const due = userProfileDueAt(row, this.debounceMs)
    if (parseUserProfileManifest(row.manifestJson).sections.length) {
      this.maintenanceAt ??= now + this.maintenanceMs
    } else this.maintenanceAt = undefined
    const next = Math.min(due ?? Infinity, this.maintenanceAt ?? Infinity)
    if (!Number.isFinite(next)) return
    this.timer = setTimeout(() => void this.wake(), Math.max(0, next - now))
    this.timer.unref?.()
  }

  private async wake(): Promise<void> {
    this.timer = undefined
    if (this.stopped || this.running) return
    const now = this.now()
    this.maintenanceAt = undefined
    if (reconcileUserProfileSources(this.db, now)) {
      this.changed?.()
      this.schedule()
      return
    }
    const row = readUserProfileRow(this.db)
    const due = userProfileDueAt(row, this.debounceMs)
    if (due === null || due > this.now()) {
      this.schedule()
      return
    }
    await this.runDistillation()
  }

  private async runDistillation(): Promise<void> {
    if (this.running || this.stopped) return
    this.running = true
    const controller = new AbortController()
    this.controller = controller
    const timeout = () => controller.abort(new UserProfileDistillError('model_timeout'))
    const deadline = setTimeout(timeout, 900_000)
    deadline.unref?.()
    try {
      const startedAt = this.now()
      this.runningSince = startedAt
      this.progress = null
      const snapshot = profileInputSnapshot(this.db, startedAt)
      const epoch = this.memories.epoch()
      if (snapshot.memories.length === 0) {
        writeGeneratedUserProfile(this.db, {
          manifest: { sections: [] },
          inputHash: snapshot.inputHash,
          sourceEpoch: epoch,
          generatedAt: startedAt,
          now: startedAt
        })
        this.failures = 0
        this.changed?.()
        return
      }
      const row = readUserProfileRow(this.db)
      if (
        row.forceAt === null &&
        row.dirtyAt !== null &&
        row.inputHash === snapshot.inputHash &&
        row.markdown.trim() &&
        !row.lastError
      ) {
        clearUserProfileDirty(this.db)
        this.changed?.()
        return
      }
      const model = this.modelProvider()
      if (!model) throw new UserProfileDistillError('model_unavailable')
      const preferences = wooPreferences(this.db)
      this.activeSources = new Set(snapshot.memories.map((m) => m.id))
      const habits = globalHabitLines(this.db, startedAt)
      const manifest = await distillUserProfile({
        habits,
        snapshot,
        preferences,
        model: async (prompt, signal) => {
          signal.throwIfAborted()
          const timer = setTimeout(timeout, 120_000)
          timer.unref?.()
          const cancelled = Promise.withResolvers<never>()
          const abort = () => cancelled.reject(signal.reason)
          signal.addEventListener('abort', abort, { once: true })
          try {
            return await Promise.race([
              cancelled.promise,
              Promise.resolve().then(() => {
                signal.throwIfAborted()
                return model(prompt, signal)
              })
            ])
          } finally {
            clearTimeout(timer)
            signal.removeEventListener('abort', abort)
          }
        },
        signal: controller.signal,
        onProgress: (progress) => {
          this.progress = progress
        }
      })
      if (controller.signal.aborted) return
      const latest = profileInputSnapshot(this.db, this.now())
      if (
        latest.inputHash !== snapshot.inputHash ||
        JSON.stringify(habits) !== JSON.stringify(globalHabitLines(this.db, this.now())) ||
        JSON.stringify(wooPreferences(this.db)) !== JSON.stringify(preferences)
      )
        throw new UserProfileDistillError('input_changed')
      const revisions = new Map(latest.memories.map((m) => [m.id, m.revision]))
      for (const section of manifest.sections)
        for (const item of section.items)
          for (const ref of item.sources) {
            ref.revision = revisions.get(ref.id)!
          }
      writeGeneratedUserProfile(this.db, {
        manifest,
        inputHash: snapshot.inputHash,
        sourceEpoch: epoch,
        generatedAt: this.now(),
        now: this.now()
      })
      this.failures = 0
      this.changed?.()
    } catch (error) {
      if (
        this.stopped ||
        (controller.signal.aborted &&
          !(controller.signal.reason instanceof UserProfileDistillError))
      )
        return
      this.failures = Math.min(this.failures + 1, 8)
      const delay = Math.min(this.debounceMs, 60_000 * 2 ** (this.failures - 1))
      markUserProfileFailure(
        this.db,
        errorCode(controller.signal.reason ?? error),
        this.now() + delay
      )
      this.changed?.()
    } finally {
      clearTimeout(deadline)
      this.running = false
      this.activeSources = undefined
      this.controller = undefined
      this.runningSince = null
      this.progress = null
      this.schedule()
    }
  }
}
