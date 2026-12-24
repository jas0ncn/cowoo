import { RELEASE_NOTE_LOCALES, type ReleaseNotesDocument } from '@cowoo/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useReleaseNotesStore } from './release-notes-store'

function createNotes(version: string): ReleaseNotesDocument {
  return {
    version,
    locales: Object.fromEntries(
      RELEASE_NOTE_LOCALES.map((locale) => [
        locale,
        { highlights: ['A useful change.'], fullNotes: '- A useful change.' }
      ])
    ) as ReleaseNotesDocument['locales']
  }
}

const current = createNotes('0.18.0')
const pending = createNotes('0.18.0')
let bridge: NonNullable<Window['cowooDesktop']>

beforeEach(() => {
  bridge = {
    getReleaseNotesState: vi.fn(async () => ({ current, pending })),
    markMainWindowReady: vi.fn(async () => undefined),
    markReleaseNotesShown: vi.fn(async () => true),
    skipPendingReleaseNotes: vi.fn(async () => undefined)
  } as unknown as NonNullable<Window['cowooDesktop']>
  vi.stubGlobal('window', { cowooDesktop: bridge })
  useReleaseNotesStore.setState({
    status: 'idle',
    currentNotes: null,
    pendingNotes: null,
    dialog: null
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('hydrates the bundled current notes and a pending upgrade prompt', async () => {
  await useReleaseNotesStore.getState().hydrate()
  expect(useReleaseNotesStore.getState()).toMatchObject({
    status: 'ready',
    currentNotes: current,
    pendingNotes: pending
  })
  await useReleaseNotesStore.getState().markMainWindowReady()
  expect(bridge.markMainWindowReady).toHaveBeenCalledOnce()
})

it('opens the startup prompt, then records it as shown after it is mounted', async () => {
  await useReleaseNotesStore.getState().hydrate()
  expect(useReleaseNotesStore.getState().openStartup()).toBe(true)
  expect(useReleaseNotesStore.getState().pendingNotes).toBe(pending)
  expect(useReleaseNotesStore.getState().dialog).toEqual({ mode: 'startup', notes: pending })
  expect(bridge.markReleaseNotesShown).not.toHaveBeenCalled()

  await useReleaseNotesStore.getState().markStartupShown()
  expect(bridge.markReleaseNotesShown).toHaveBeenCalledOnce()
  expect(useReleaseNotesStore.getState().pendingNotes).toBeNull()
  useReleaseNotesStore.getState().closeDialog()
  expect(useReleaseNotesStore.getState().dialog).toBeNull()
})

it('skips an interactive startup without marking the notes as shown', async () => {
  await useReleaseNotesStore.getState().hydrate()
  await useReleaseNotesStore.getState().skipStartup()

  expect(bridge.skipPendingReleaseNotes).toHaveBeenCalledOnce()
  expect(bridge.markReleaseNotesShown).not.toHaveBeenCalled()
  expect(useReleaseNotesStore.getState().pendingNotes).toBeNull()
})

it('opens current notes on demand independently of the pending prompt', async () => {
  await useReleaseNotesStore.getState().hydrate()
  useReleaseNotesStore.getState().skipStartup()
  await Promise.resolve()
  useReleaseNotesStore.getState().openCurrent()

  expect(useReleaseNotesStore.getState().dialog).toEqual({ mode: 'manual', notes: current })
})
