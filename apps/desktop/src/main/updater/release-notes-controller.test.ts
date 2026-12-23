import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RELEASE_NOTE_LOCALES, type ReleaseNotesDocument } from '@cowoo/shared'
import { ReleaseNotesController } from './release-notes-controller.js'

vi.mock('electron', () => ({ app: { getVersion: () => '0.18.0' } }))

let directory: string
let stateFile: string
let notesFile: string

function createNotes(version = '0.18.0'): ReleaseNotesDocument {
  return {
    version,
    locales: Object.fromEntries(
      RELEASE_NOTE_LOCALES.map((locale) => [
        locale,
        {
          highlights: ['Offline release notes are available.'],
          fullNotes: '### Features\n\n- Offline release notes are available.'
        }
      ])
    ) as ReleaseNotesDocument['locales']
  }
}

function writeState(state: {
  lastRunVersion: string | null
  pendingReleaseNotesVersion: string | null
  lastShownReleaseNotesVersion: string | null
}) {
  writeFileSync(stateFile, JSON.stringify(state))
}

function readState() {
  return JSON.parse(readFileSync(stateFile, 'utf8'))
}

function createController(currentVersion = '0.18.0') {
  return new ReleaseNotesController({ stateFile, notesFile, currentVersion })
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'cowoo-release-state-'))
  stateFile = join(directory, 'update-state.json')
  notesFile = join(directory, 'release-notes.json')
  writeFileSync(notesFile, JSON.stringify(createNotes()))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

it('does not prompt on a fresh install and records the version when the workspace is ready', () => {
  const controller = createController()
  expect(controller.getReleaseNotesState().pending).toBeNull()
  expect(controller.getState().lastRunVersion).toBeNull()

  controller.markMainWindowReady()

  expect(readState()).toEqual({
    lastRunVersion: '0.18.0',
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: null
  })
  expect(createController().getReleaseNotesState().pending).toBeNull()
})

it('keeps an upgrade pending until the first successful display, then shows it only once', () => {
  writeState({
    lastRunVersion: '0.17.9',
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: '0.17.8'
  })
  const controller = createController()
  expect(controller.getState()).toEqual({
    lastRunVersion: '0.17.9',
    pendingReleaseNotesVersion: '0.18.0',
    lastShownReleaseNotesVersion: '0.17.8'
  })
  expect(controller.getReleaseNotesState().pending?.version).toBe('0.18.0')

  controller.markMainWindowReady()
  const afterReady = createController()
  expect(afterReady.getState()).toEqual({
    lastRunVersion: '0.18.0',
    pendingReleaseNotesVersion: '0.18.0',
    lastShownReleaseNotesVersion: '0.17.8'
  })

  expect(afterReady.markReleaseNotesShown()).toBe(true)
  expect(afterReady.getState()).toEqual({
    lastRunVersion: '0.18.0',
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: '0.18.0'
  })
  expect(afterReady.markReleaseNotesShown()).toBe(false)
  expect(createController().getReleaseNotesState().pending).toBeNull()
})

it('skips the current launch without marking the notes as shown', () => {
  writeState({
    lastRunVersion: '0.17.9',
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: '0.17.8'
  })
  const controller = createController()
  controller.markMainWindowReady()
  controller.skipPendingReleaseNotes()

  expect(controller.getState()).toEqual({
    lastRunVersion: '0.18.0',
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: '0.17.8'
  })
  expect(createController().getReleaseNotesState().pending).toBeNull()
})

it('clears pending notes and records the version on a downgrade', () => {
  writeState({
    lastRunVersion: '0.19.0',
    pendingReleaseNotesVersion: '0.19.0',
    lastShownReleaseNotesVersion: '0.18.0'
  })
  const controller = createController('0.18.0')
  expect(controller.getState()).toEqual({
    lastRunVersion: '0.18.0',
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: '0.18.0'
  })
  expect(controller.getReleaseNotesState().pending).toBeNull()
})

it('does not show the same version again after a downgrade and re-upgrade', () => {
  writeState({
    lastRunVersion: '0.17.9',
    pendingReleaseNotesVersion: '0.18.0',
    lastShownReleaseNotesVersion: '0.18.0'
  })
  const controller = createController()
  expect(controller.getState().pendingReleaseNotesVersion).toBe('0.18.0')
  expect(controller.getReleaseNotesState().pending).toBeNull()
  expect(readState().pendingReleaseNotesVersion).toBeNull()
})

it.each(['missing', 'corrupt', 'mismatch'] as const)(
  'does not expose or retain pending notes when the packaged file is %s',
  (reason) => {
    writeState({
      lastRunVersion: '0.17.9',
      pendingReleaseNotesVersion: null,
      lastShownReleaseNotesVersion: null
    })
    if (reason === 'missing') rmSync(notesFile)
    else if (reason === 'corrupt') writeFileSync(notesFile, '{')
    else writeFileSync(notesFile, JSON.stringify(createNotes('0.19.0')))

    const controller = createController()
    expect(controller.getReleaseNotesState()).toEqual({ current: null, pending: null })
    expect(readState().pendingReleaseNotesVersion).toBeNull()
  }
)

it('recovers from corrupt state as a fresh install', () => {
  writeFileSync(stateFile, '{')
  const controller = createController()
  expect(controller.getState()).toEqual({
    lastRunVersion: null,
    pendingReleaseNotesVersion: null,
    lastShownReleaseNotesVersion: null
  })
})
