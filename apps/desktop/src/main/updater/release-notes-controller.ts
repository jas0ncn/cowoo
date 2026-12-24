import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  compareAppVersions,
  createInitialUpdateReleaseState,
  diagnosticErrorCode,
  ReleaseNotesDocumentSchema,
  UpdateReleaseStateSchema,
  writeDiagnosticLog,
  type ReleaseNotesDocument,
  type ReleaseNotesState,
  type UpdateReleaseState
} from '@cowoo/shared'
import { app } from 'electron'

export interface ReleaseNotesControllerOptions {
  readonly stateFile: string
  readonly notesFile?: string
  readonly currentVersion?: string
}

function normalizeVersion(version: string | null | undefined): string | null {
  const normalized = String(version ?? '')
    .trim()
    .replace(/^v/, '')
  return normalized || null
}

function readUpdateReleaseState(stateFile: string): UpdateReleaseState {
  try {
    const parsed = UpdateReleaseStateSchema.partial().safeParse(
      JSON.parse(readFileSync(stateFile, 'utf8'))
    )
    if (!parsed.success) return createInitialUpdateReleaseState()
    return {
      lastRunVersion: normalizeVersion(parsed.data.lastRunVersion),
      pendingReleaseNotesVersion: normalizeVersion(parsed.data.pendingReleaseNotesVersion),
      lastShownReleaseNotesVersion: normalizeVersion(parsed.data.lastShownReleaseNotesVersion)
    }
  } catch {
    return createInitialUpdateReleaseState()
  }
}

function readPackagedReleaseNotes(
  notesFile: string,
  currentVersion: string
): ReleaseNotesDocument | null {
  try {
    const parsed = ReleaseNotesDocumentSchema.safeParse(JSON.parse(readFileSync(notesFile, 'utf8')))
    return parsed.success && parsed.data.version === currentVersion ? parsed.data : null
  } catch {
    return null
  }
}

export class ReleaseNotesController {
  private readonly stateFile: string
  private readonly currentVersion: string
  private readonly notes: ReleaseNotesDocument | null
  private state: UpdateReleaseState

  constructor(options: ReleaseNotesControllerOptions) {
    this.stateFile = options.stateFile
    this.currentVersion = normalizeVersion(options.currentVersion ?? app.getVersion()) ?? ''
    const notesFile = options.notesFile ?? join(process.resourcesPath, 'release-notes.json')
    this.notes = readPackagedReleaseNotes(notesFile, this.currentVersion)
    this.state = readUpdateReleaseState(this.stateFile)
    this.reconcileStartupState()
  }

  getState(): UpdateReleaseState {
    return { ...this.state }
  }

  getReleaseNotesState(): ReleaseNotesState {
    const pending = this.getPendingDocument()
    if (this.state.pendingReleaseNotesVersion === this.currentVersion && !pending) {
      this.clearPending()
    }
    return { current: this.notes, pending }
  }

  markMainWindowReady(): void {
    if (!this.currentVersion || this.state.lastRunVersion === this.currentVersion) return
    this.setState({ lastRunVersion: this.currentVersion })
  }

  markReleaseNotesShown(): boolean {
    const pending = this.getPendingDocument()
    if (!pending) {
      if (this.state.pendingReleaseNotesVersion !== null) this.clearPending()
      return false
    }
    this.setState({
      pendingReleaseNotesVersion: null,
      lastShownReleaseNotesVersion: this.currentVersion
    })
    return true
  }

  skipPendingReleaseNotes(): void {
    if (this.state.pendingReleaseNotesVersion !== null) this.clearPending()
  }

  private getPendingDocument(): ReleaseNotesDocument | null {
    if (this.state.pendingReleaseNotesVersion !== this.currentVersion) return null
    if (this.state.lastShownReleaseNotesVersion === this.currentVersion) return null
    return this.notes
  }

  private reconcileStartupState(): void {
    if (!this.currentVersion) {
      this.clearPending()
      return
    }
    if (!this.state.lastRunVersion) {
      if (this.state.pendingReleaseNotesVersion !== null) this.clearPending()
      return
    }
    const comparison = compareAppVersions(this.currentVersion, this.state.lastRunVersion)
    if (comparison === null) {
      if (this.state.pendingReleaseNotesVersion !== null) this.clearPending()
      return
    }
    if (comparison > 0) {
      this.setState({ pendingReleaseNotesVersion: this.currentVersion })
    } else if (comparison < 0) {
      this.setState({
        lastRunVersion: this.currentVersion,
        pendingReleaseNotesVersion: null
      })
    } else if (this.state.pendingReleaseNotesVersion !== this.currentVersion) {
      this.clearPending()
    }
  }

  private clearPending(): void {
    this.setState({ pendingReleaseNotesVersion: null })
  }

  private setState(patch: Partial<UpdateReleaseState>): void {
    const next = { ...this.state, ...patch }
    if (
      next.lastRunVersion === this.state.lastRunVersion &&
      next.pendingReleaseNotesVersion === this.state.pendingReleaseNotesVersion &&
      next.lastShownReleaseNotesVersion === this.state.lastShownReleaseNotesVersion
    ) {
      return
    }
    this.state = next
    this.persist()
  }

  private persist(): void {
    const temporary = `${this.stateFile}.${process.pid}.tmp`
    try {
      mkdirSync(dirname(this.stateFile), { recursive: true })
      writeFileSync(temporary, JSON.stringify(this.state, null, 2), { mode: 0o600 })
      renameSync(temporary, this.stateFile)
    } catch (error) {
      try {
        rmSync(temporary, { force: true })
      } catch {
        // Ignore cleanup failures after a failed state write.
      }
      writeDiagnosticLog(console.warn, 'updater', 'update_state_persist_failed', {
        code: diagnosticErrorCode(error)
      })
    }
  }
}
