import { expect, it, vi } from 'vitest'
import { memoryFixture } from './memory-fixture.test-support.js'
import { fallbackProfile } from './profile-choices.js'
import { WooLetterWriter } from './woo-letter.js'

function addPreview(view: ReturnType<typeof fallbackProfile>) {
  view.manifest.sections = [
    {
      id: 'preferences',
      items: [
        {
          text: 'Show previews.',
          sources: [{ id: 'preview', revision: 1, hash: 'a'.repeat(64) }],
          origin: 'explicit',
          confidence: 1,
          visibility: 'woo',
          lastConfirmedAt: null
        }
      ]
    }
  ]
}

const output = {
  opening: 'I remember the prototype preview.'
}
it('coalesces reads, aborts obsolete summaries and ignores late results', async () => {
  const f = memoryFixture()
  const writer = new WooLetterWriter()
  try {
    const view = fallbackProfile(f.db)
    view.preferences = {
      workStyle: 'builder',
      tone: 'warm',
      temperament: 'curious',
      replyFormat: 'summary',
      name: 'Private name',
      about: 'My private introduction'
    }
    const unavailable = vi.fn()
    writer.model = unavailable
    expect(writer.read(f.db, view, 'en', 100).composing).toBe(false)
    expect(unavailable).not.toHaveBeenCalled()
    const late = Promise.withResolvers<unknown>()
    const run = vi
      .fn(async (_prompt: string, _signal: AbortSignal): Promise<unknown> => output)
      .mockImplementationOnce(() => late.promise)
    addPreview(view)
    writer.model = () => run
    const read = () => writer.read(f.db, view, 'en', 100)
    expect(read().composing).toBe(true)
    expect(read().letter).toBeNull()
    await Promise.resolve()
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0]![0]).not.toContain('Private name')
    expect(run.mock.calls[0]![0]).not.toContain('private introduction')
    view.revision++
    read()
    expect(run.mock.calls[0]![1].aborted).toBe(true)
    await vi.waitFor(() => expect(read().letter).toEqual(output))
    late.resolve({ ...output, opening: 'Expired text' })
    await Promise.resolve()
    expect(read().letter).toEqual(output)
    expect(run).toHaveBeenCalledTimes(2)
    view.manifest.sections = []
    expect(read().letter).toBeNull()
  } finally {
    writer.clear()
    f.database.close()
  }
})

it('drops invalid output and backs off after a timeout', async () => {
  vi.useFakeTimers()
  const f = memoryFixture()
  const writer = new WooLetterWriter()
  try {
    const view = fallbackProfile(f.db)
    view.preferences = {
      workStyle: 'builder',
      tone: 'warm',
      temperament: 'curious',
      replyFormat: 'summary',
      name: 'Alex',
      about: ''
    }
    const run = vi
      .fn(async (_prompt: string, _signal: AbortSignal): Promise<unknown> => ({
        ...output,
        opening: 'See https://example.org'
      }))
      .mockImplementationOnce(() => new Promise(() => {}))
    addPreview(view)
    writer.model = () => run
    const read = () => writer.read(f.db, view, 'en', Date.now())
    read()
    await vi.advanceTimersByTimeAsync(61000)
    expect(run.mock.calls[0]![1].aborted).toBe(true)
    expect(read()).toMatchObject({ letter: null, composing: false })
    expect(run).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(900000)
    read()
    await vi.advanceTimersByTimeAsync(1)
    expect(read()).toMatchObject({ letter: null, composing: false })
    expect(run).toHaveBeenCalledTimes(2)
  } finally {
    writer.clear()
    f.database.close()
    vi.useRealTimers()
  }
})
