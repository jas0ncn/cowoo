import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyChoices, chooseVisibility, fallbackProfile } from './profile-choices.js'
import { teamProfile } from './team-profile.js'
import { readWooPreferences } from '../woo/woo-preferences.js'
import { readTurnProfile } from '../woo/user-profile-injection.js'
import { buildMemoryContext } from './memory-context-builder.js'
import { memoryFixture } from './memory-fixture.test-support.js'
import { UserProfileService } from './user-profile-service.js'
import {
  markUserProfileForce,
  readEffectiveUserProfile,
  readUserProfileRow,
  readUserProfileView
} from './user-profile-store.js'
import { hashText } from './user-profile-renderer.js'
import {
  activeGeneralProfileMemories,
  memoryContentHash,
  profileInputSnapshot
} from './user-profile-sources.js'

const diagramOutput = (id: string) => ({
  sections: [{ id: 'other', items: [{ text: 'Prefer diagrams', sources: [id] }] }]
})

let f: ReturnType<typeof memoryFixture>

beforeEach(() => {
  f = memoryFixture()
})

afterEach(() => {
  vi.useRealTimers()
  f.database.close()
})

const draft = (title: string, content: string, patch: object = {}) => ({
  title,
  content,
  kind: 'preference' as const,
  form: 'fact' as const,
  ...patch
})

function addUserMemory(op: string, title: string, content: string, patch: object = {}) {
  return f.store.apply(f.desktop, op, {
    action: 'create',
    source: 'manual',
    draft: draft(title, content, patch)
  })
}

function serviceWith(
  model: () => ((prompt: string, signal: AbortSignal) => Promise<unknown>) | undefined,
  now: () => number
) {
  const changed = vi.fn()
  const service = new UserProfileService({
    db: f.db,
    memories: f.store,
    model,
    now,
    debounceMs: 4 * 60 * 60 * 1000,
    maintenanceMs: 60 * 60 * 1000,
    changed
  })
  f.store.setMutationObserver((mutation) => service.onMemoryMutation(mutation))
  return { service, changed }
}

describe('user profile distillation', () => {
  it('ignores unrelated activity and schedules uncited corrections', async () => {
    const m = addUserMemory('first', 'First', 'Prefer diagrams')
    const model = vi.fn(async () => {
      f.store.apply(f.a, 'agent', {
        action: 'create',
        source: 'manual',
        draft: draft('Agent', 'Review diffs', { projectId: 'a' })
      })
      return { sections: [] }
    })
    const { service } = serviceWith(
      () => model,
      () => 100
    )
    service.start()
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    expect(model).toHaveBeenCalledTimes(1)
    f.store.apply(f.desktop, 'edit', {
      action: 'update',
      id: m.id,
      revision: 1,
      patch: { content: 'Prefer examples' }
    })
    expect(service.view().dueAt).toBe(100 + 14400000)
    service.stop()
  })
  it('aborts pending batches on forget before sending the withdrawn source', async () => {
    for (let i = 0; i < 8; i++) addUserMemory('m' + i, 'Note', 'Note ' + i + ' ' + 'x'.repeat(1700))
    const withdrawn = profileInputSnapshot(f.db, 100).batches[1]![0]!
    const model = vi
      .fn(async (_prompt: string, _signal: AbortSignal): Promise<unknown> => ({ sections: [] }))
      .mockImplementationOnce(() => new Promise(() => {}))
    const { service } = serviceWith(
      () => model,
      () => 100
    )
    service.start()
    await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(1))
    f.store.apply(f.desktop, 'withdraw', {
      action: 'forget',
      id: withdrawn.id,
      revision: withdrawn.revision
    })
    expect(model.mock.calls[0]![1].aborted).toBe(true)
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    for (const [prompt] of model.mock.calls) expect(prompt).not.toContain(withdrawn.id)
    service.stop()
  })

  it('keeps a week of idle maintenance silent across restart and prunes history', async () => {
    vi.useFakeTimers({ now: 100 })
    const memory = addUserMemory('one', 'One', 'Prefer diagrams')
    let calls = 0
    const model = vi.fn(async () => {
      calls++
      return {
        sections: [
          { id: 'other', items: [{ text: 'Use diagrams ' + calls, sources: [memory.id] }] }
        ]
      }
    })
    const { service } = serviceWith(() => model, Date.now)
    service.start()
    await vi.advanceTimersByTimeAsync(20)
    for (let i = 0; i < 35; i++) {
      service.refreshNow()
      await vi.advanceTimersByTimeAsync(10)
    }
    expect(service.history().items).toHaveLength(30)
    expect(service.revision(6)).toBeNull()
    addUserMemory('two', 'Two', 'Keep feedback actionable')
    await vi.advanceTimersByTimeAsync(3600000)
    service.stop()
    const restart = serviceWith(() => model, Date.now).service
    restart.start()
    await vi.advanceTimersByTimeAsync(3 * 3600000 - 1)
    expect(model).toHaveBeenCalledTimes(36)
    await vi.advanceTimersByTimeAsync(7 * 86400000)
    expect(model).toHaveBeenCalledTimes(37)
    expect(restart.view().pending).toBe(false)
    f.store.apply(f.desktop, 'forget', { action: 'forget', id: memory.id, revision: 1 })
    for (const row of restart.history().items) {
      const saved = restart.revision(row.revision)!
      expect(saved.markdown).not.toContain('Use diagrams')
      expect(saved.contentHash).toBe(hashText(saved.markdown))
    }
    restart.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('aborts a stalled model and retries after backoff', async () => {
    vi.useFakeTimers({ now: 100 })
    addUserMemory('m', 'One', 'Prefer examples')
    const model = vi
      .fn(async (_prompt: string, _signal: AbortSignal): Promise<unknown> => ({ sections: [] }))
      .mockImplementationOnce(() => new Promise(() => {}))
    const { service } = serviceWith(() => model, Date.now)
    service.start()
    await vi.advanceTimersByTimeAsync(120001)
    expect(service.view()).toMatchObject({ running: false, lastError: 'model_timeout' })
    expect(model.mock.calls[0]![1].aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(60000)
    expect(service.view()).toMatchObject({ pending: false, lastError: null })
    service.stop()
  })
  it('maintains expiry while a later debounce is pending', async () => {
    vi.useFakeTimers({ now: 100 })
    const m = addUserMemory('m', 'One', 'Prefer examples', { expiresAt: 500 })
    const { service } = serviceWith(
      () => async () => ({
        sections: [{ id: 'other', items: [{ text: 'Prefer examples', sources: [m.id] }] }]
      }),
      Date.now
    )
    service.start()
    await vi.advanceTimersByTimeAsync(10)
    addUserMemory('other', 'Other', 'Prefer short reviews')
    await vi.advanceTimersByTimeAsync(3600000)
    expect(readUserProfileRow(f.db).markdown).toBe('')
    service.stop()
  })
  it('distills only general active user memories and renders deterministic preferences', async () => {
    const general = addUserMemory('general', 'Review style', 'Review plans before implementation')
    addUserMemory('project', 'Project habit', 'PROJECT_SENTINEL use project workflow', {
      projectId: 'a'
    })
    addUserMemory('sensitive', 'Salary', 'SENSITIVE_SENTINEL salary details')
    addUserMemory('expired', 'Expired', 'EXPIRED_SENTINEL', { expiresAt: 50 })
    const archived = addUserMemory('archive', 'Archived', 'ARCHIVED_SENTINEL')
    f.store.apply(f.desktop, 'archive-op', {
      action: 'archive',
      id: archived.id,
      revision: archived.revision
    })
    f.store.apply(f.a, 'agent', {
      action: 'create',
      source: 'manual',
      draft: draft('Agent', 'AGENT_SENTINEL', { projectId: 'a' })
    })
    f.db.prepare('UPDATE woo_preferences SET preferences_json=?,revision=1 WHERE id=1').run(
      JSON.stringify({
        name: 'Alex',
        workStyle: 'builder',
        temperament: 'curious',
        replyFormat: 'summary',
        tone: 'direct',
        about: 'Ships small changes'
      })
    )
    let now = 100
    const prompts: string[] = []
    const model = vi.fn(async (prompt: string) => {
      prompts.push(prompt)
      return {
        sections: [
          {
            id: 'work_style',
            items: [{ text: 'Review plans before implementation', sources: [general.id] }]
          }
        ]
      }
    })
    const { service } = serviceWith(
      () => model,
      () => now
    )
    service.start()
    await vi.waitFor(() => expect(service.view().revision).toBeGreaterThan(0))
    await vi.waitFor(() => expect(service.view().markdown).toContain('Review plans'))
    expect(model).toHaveBeenCalledTimes(1)
    expect(prompts[0]).toContain('Review plans before implementation')
    expect(prompts[0]).not.toContain('PROJECT_SENTINEL')
    expect(prompts[0]).not.toContain('SENSITIVE_SENTINEL')
    expect(prompts[0]).not.toContain('EXPIRED_SENTINEL')
    expect(prompts[0]).not.toContain('ARCHIVED_SENTINEL')
    expect(prompts[0]).not.toContain('AGENT_SENTINEL')
    const view = service.view()
    expect(view.preferences?.tone).toBe('direct')
    expect(view.manifest.sections[0]?.items[0]).toMatchObject({
      visibility: 'woo',
      origin: 'explicit',
      confidence: 1,
      lastConfirmedAt: 100
    })
    expect(view.markdown).toContain('# User Profile')
    expect(view.markdown).toContain('## Basics')
    expect(view.markdown).toContain('- Tone: direct')
    expect(view.markdown).toContain('## Work Style')
    expect(view.sources).toMatchObject([
      { id: general.id, title: 'Review style', status: 'active' }
    ])
    expect(f.db.prepare('SELECT count(*) AS n FROM user_profile').get()).toEqual({ n: 1 })
    service.stop()
  })

  it('debounces normal additions for four hours but strips and rebuilds forgotten sources immediately', async () => {
    let now = 100
    let calls = 0
    const model = vi.fn(async () => {
      calls++
      if (calls === 1) {
        const memory = activeGeneralProfileMemories(f.db, now)[0]!
        return {
          sections: [
            {
              id: 'preferences',
              items: [{ text: 'Prefer short reviews', sources: [memory.id] }]
            }
          ]
        }
      }
      return { sections: [] }
    })
    const { service } = serviceWith(
      () => model,
      () => now
    )
    const first = addUserMemory('first', 'Reviews', 'Prefer short reviews')
    service.start()
    await vi.waitFor(() => expect(service.view().markdown).toContain('Prefer short reviews'))
    const revisionAfterFirst = service.view().revision
    now += 1000
    const second = addUserMemory('second', 'Planning', 'Plan before coding')
    await vi.waitFor(() => expect(service.view().pending).toBe(true))
    expect(calls).toBe(1)
    const view = service.view()
    expect(view.dueAt).toBe(now + 4 * 60 * 60 * 1000)
    expect(view.revision).toBe(revisionAfterFirst)
    expect(second.id).toBeTruthy()

    now += 2000
    f.store.apply(f.desktop, 'forget-first', {
      action: 'forget',
      id: first.id,
      revision: first.revision
    })
    const afterForget = service.view()
    expect(afterForget.markdown).not.toContain('Prefer short reviews')
    expect(afterForget.markdown).not.toContain(first.id)
    expect(afterForget.manifest.sections).toEqual([])
    expect(afterForget.dueAt).toBe(now)
    await vi.waitFor(() => expect(calls).toBe(2))
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    expect(service.view().markdown).not.toContain('Prefer short reviews')
    service.stop()
  })

  it('rejects invalid sources and records a fixed error without overwriting a valid profile', async () => {
    let now = 100
    let fail = false
    const memory = addUserMemory('one', 'Fact', 'Keep changes small')
    const model = vi.fn(async () => {
      if (fail)
        return { sections: [{ id: 'preferences', items: [{ text: 'X', sources: ['unknown'] }] }] }
      return {
        sections: [
          { id: 'preferences', items: [{ text: 'Keep changes small', sources: [memory.id] }] }
        ]
      }
    })
    const { service } = serviceWith(
      () => model,
      () => now
    )
    service.start()
    await vi.waitFor(() => expect(service.view().markdown).toContain('Keep changes small'))
    const valid = service.view()
    fail = true
    now += 1
    markUserProfileForce(f.db, now)
    service.refreshNow()
    await vi.waitFor(() => expect(service.view().lastError).toBe('invalid_source'))
    expect(service.view().markdown).toBe(valid.markdown)
    expect(readUserProfileRow(f.db).lastError).toBe('invalid_source')
    service.stop()
  })

  it('injects the profile only into owner turns and tracks cited source exposures', async () => {
    const memory = addUserMemory('one', 'Style', 'Lead with the recommendation')
    const hash = memoryContentHash({
      kind: 'preference',
      form: 'fact',
      content: 'Lead with the recommendation'
    })
    f.db
      .prepare(
        `UPDATE user_profile SET markdown=?,manifest_json=?,revision=1,content_hash=?,generated_at=?,updated_at=?`
      )
      .run(
        '# User Profile\n\n## Long-Term Preferences\n- Lead with the recommendation\n',
        JSON.stringify({
          sections: [
            {
              id: 'preferences',
              items: [
                {
                  text: 'Lead with the recommendation',
                  sources: [{ id: memory.id, revision: memory.revision, hash }]
                }
              ]
            }
          ]
        }),
        hashText('# User Profile\n\n## Long-Term Preferences\n- Lead with the recommendation\n'),
        100,
        100
      )
    const owner = await readTurnProfile(f.db, undefined, true, { now: 200 })
    expect(owner.userProfileSection).toContain('Lead with the recommendation')
    expect(owner.profileExposures).toEqual([{ id: memory.id, revision: memory.revision }])
    expect(
      (await readTurnProfile(f.db, undefined, false, { now: 200 })).userProfileSection
    ).toBeNull()
    expect(
      (
        await readTurnProfile(f.db, { provider: 'feishu', senderTrustTier: 'collaborator' }, true, {
          now: 200
        })
      ).userProfileSection
    ).toBeNull()
    const before = await readTurnProfile(f.db, undefined, true, { now: 200 })
    f.store.apply(f.desktop, 'forget', {
      action: 'forget',
      id: memory.id,
      revision: memory.revision
    })
    const after = await readTurnProfile(f.db, undefined, true, { now: 210 })
    expect(after.userProfileSection ?? '').not.toContain('Lead with the recommendation')
    expect(after.profileExposures).toEqual([])
    expect(before.profileFingerprint?.sharedLineHashes.length).toBeGreaterThan(0)
    expect(after.profileFingerprint?.sharedLineHashes).toEqual([])
  })

  it('drops a synthesized item when any cited source is changed', () => {
    const first = addUserMemory('first', 'One', 'Use small commits')
    const second = addUserMemory('second', 'Two', 'Keep reviews short')
    const hash = (memory: typeof first) =>
      memoryContentHash({
        kind: 'preference',
        form: 'fact',
        content: f.store.get(f.desktop, memory.id)?.content ?? ''
      })
    f.db
      .prepare(
        `UPDATE user_profile SET markdown=?,manifest_json=?,revision=1,content_hash=?,generated_at=?,updated_at=?`
      )
      .run(
        '# User Profile\n\n## Work Style\n- Work in small, reviewed steps\n',
        JSON.stringify({
          sections: [
            {
              id: 'work_style',
              items: [
                {
                  text: 'Work in small, reviewed steps',
                  sources: [
                    { id: first.id, revision: 1, hash: hash(first) },
                    { id: second.id, revision: 1, hash: hash(second) }
                  ]
                }
              ]
            }
          ]
        }),
        hashText('# User Profile\n\n## Work Style\n- Work in small, reviewed steps\n'),
        100,
        100
      )
    expect(readEffectiveUserProfile(f.db, 150)?.markdown).toContain('small, reviewed steps')
    const view = () => applyChoices(f.db, fallbackProfile(f.db))
    const choice = {
      operationId: 'share',
      sharingVersion: view().sharingVersion,
      subject: view().manifest.sections[0]!.items[0]!.subject,
      revision: 1,
      visibility: 'team'
    }
    const team = () => teamProfile(f.db, 'a', 'local', 150)
    expect(team()).toBeNull()
    chooseVisibility(f.db, view(), choice)
    expect(team()).toContain('small, reviewed steps')
    expect(team()).not.toContain('Keep reviews short')
    f.db.exec(
      "UPDATE user_profile SET manifest_json=replace(manifest_json,'small, reviewed steps','larger batches')"
    )
    expect(team()).toBeNull()
    expect(() => chooseVisibility(f.db, view(), choice)).toThrow()
    f.db.exec(
      "UPDATE user_profile SET manifest_json=replace(manifest_json,'larger batches','small, reviewed steps')"
    )
    expect(team()).toContain('small, reviewed steps')
    f.db.prepare("UPDATE memories SET data=json_set(data,'$.revision',3) WHERE id=?").run(second.id)
    expect(readEffectiveUserProfile(f.db, 150)).toBeNull()
    expect(view().manifest.sections.flatMap((section) => section.items)).toEqual([])
    expect(() => chooseVisibility(f.db, view(), choice)).toThrow()
    expect(team()).toBeNull()
    f.db.prepare("UPDATE memories SET data=json_set(data,'$.revision',1) WHERE id=?").run(second.id)
    f.store.apply(f.desktop, 'correct-second', {
      action: 'update',
      id: second.id,
      revision: second.revision,
      patch: { content: 'Keep weekly reviews short' }
    })
    expect(readEffectiveUserProfile(f.db, 150)).toBeNull()
  })

  it('rejects stale preference snapshots and injects a long owner introduction intact', async () => {
    const memory = addUserMemory('one', 'One', 'Prefer examples')
    const about = '\u4e2d'.repeat(1500)
    const model = vi.fn(async () => {
      f.db.prepare('UPDATE woo_preferences SET preferences_json=?,revision=1').run(
        JSON.stringify({
          name: 'Alex',
          about,
          workStyle: 'builder',
          temperament: 'curious',
          tone: 'direct',
          replyFormat: 'summary'
        })
      )
      return {
        sections: [{ id: 'other', items: [{ text: 'Prefer examples', sources: [memory.id] }] }]
      }
    })
    const { service } = serviceWith(
      () => model,
      () => 100
    )
    service.start()
    await vi.waitFor(() => expect(service.view().lastError).toBe('input_changed'))
    expect(service.view().manifest.sections).toEqual([])
    service.refreshNow()
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    const audience = { kind: 'woo-owner' } as const
    const profile = await readTurnProfile(f.db, undefined, true, {
      audience,
      now: 100,
      prompt: about
    })
    const result = await buildMemoryContext({
      reader: f.store,
      audience,
      taskText: '',
      profileSection: profile.userProfileSection,
      now: 100
    })
    expect(result.section).toContain(about)
    expect(result.section).toContain('Prefer examples')
    expect(result.section).toContain('zh-CN:')
    expect(result.section?.match(/^(?:ko|th|ru):/gm)?.length ?? 0).toBeLessThan(2)
    expect(result.metrics.layers.profile.count).toBe(1)
    service.stop()
  })
  it('accepts empty batches and rejects a dropped citation during reduction', async () => {
    for (let i = 0; i < 8; i++) addUserMemory('m' + i, 'Note', 'Note ' + i + ' ' + 'x'.repeat(1700))
    const batches = profileInputSnapshot(f.db, 100).batches
    const empty = { sections: [] }
    const model = vi.fn(async (): Promise<unknown> => empty)
    const { service } = serviceWith(
      () => model,
      () => 100
    )
    service.start()
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    expect(model).toHaveBeenCalledTimes(2)
    expect(service.view().lastError).toBeNull()
    model
      .mockResolvedValueOnce(diagramOutput(batches[0]![0]!.id))
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(diagramOutput(batches[0]![1]!.id))
    service.refreshNow()
    await vi.waitFor(() => expect(service.view().lastError).toBe('invalid_source'))
    expect(service.view().markdown).toBe('')
    service.stop()
  })

  it('keeps one output language through mixed batches and reduction', async () => {
    const text = '\u6211\u4e60\u60ef\u5148\u770b\u9884\u89c8 Cowoo CLI'
    for (let i = 0; i < 8; i++) {
      const body = i < 6 ? text : 'Keep a preview'
      addUserMemory('language-' + i, 'Preview', body + ' ' + i + ' ' + 'x'.repeat(1700))
    }
    const languages: string[] = []
    const model = async (prompt: string) => {
      const data = JSON.parse(prompt.split('\n\n').at(-1)!)
      languages.push(data.outputLanguage)
      const sources = data.memories ? [data.memories[0].id] : data.items[0].sources
      return { sections: [{ id: 'preferences', items: [{ text, sources }] }] }
    }
    const { service } = serviceWith(
      () => model,
      () => 100
    )
    service.start()
    try {
      await vi.waitFor(() => expect(service.view().markdown).toContain(text))
      expect(languages).toEqual(['Chinese', 'Chinese', 'Chinese'])
    } finally {
      service.stop()
    }
  })

  it('batches large inputs, reports progress, merges partial profiles and keeps revision history', async () => {
    const now = 100
    for (let index = 0; index < 8; index++) {
      addUserMemory('bulk-' + index, 'Bulk ' + index, 'Note ' + index + ' ' + 'a'.repeat(1700))
    }
    const gate = Promise.withResolvers<void>()
    let first = true
    const prompts: string[] = []
    const model = vi.fn(async (prompt: string) => {
      prompts.push(prompt)
      if (first) {
        first = false
        await gate.promise
      }
      const payload = JSON.parse(prompt.split('\n\n').at(-1)!) as {
        memories?: Array<{ id: string }>
        items?: Array<{ text: string; sources: string[] }>
      }
      if (payload.memories) {
        const memory = payload.memories[0]!
        return {
          sections: [
            {
              id: 'other',
              items: [{ text: 'Batch ' + memory.id.slice(-4), sources: [memory.id] }]
            }
          ]
        }
      }
      return {
        sections: [{ id: 'other', items: payload.items ?? [] }]
      }
    })
    const { service } = serviceWith(
      () => model,
      () => now
    )
    service.start()
    await vi.waitFor(() => expect(service.view().running).toBe(true))
    expect(service.view().progress).toEqual({ phase: 'map', completed: 0, total: 2 })
    gate.resolve()
    await vi.waitFor(() => expect(service.view().markdown).toContain('Batch'))
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    expect(model).toHaveBeenCalledTimes(3)
    expect(prompts.filter((prompt) => prompt.includes('"memories"'))).toHaveLength(2)
    const reduced = JSON.parse(prompts.at(-1)!.split('\n\n').at(-1)!) as {
      items: Array<{ text: string; sources: string[] }>
    }
    expect(reduced.items).toHaveLength(2)
    expect(service.view().manifest.sections[0]?.items.map((item) => item.sources.length)).toEqual([
      1, 1
    ])
    expect(service.view().running).toBe(false)
    expect(service.view().runningSince).toBeNull()

    const history = service.history()
    expect(history.items.map((item) => item.revision)).toEqual([1])
    expect(service.revision(1)?.markdown).toContain('Batch')
    expect(service.revision(99)).toBeNull()
    expect(service.history(1).items).toHaveLength(1)
    service.refreshNow()
    await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(6))
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    expect(service.view().revision).toBe(1)
    expect(service.history().items).toHaveLength(1)
    f.db.prepare('UPDATE woo_preferences SET preferences_json=?,revision=1 WHERE id=1').run(
      JSON.stringify({
        name: '',
        workStyle: 'builder',
        temperament: 'curious',
        replyFormat: 'summary',
        tone: 'warm',
        about: 'Prefers short notes'
      })
    )
    service.syncStructuredPreferences()
    expect(service.view().revision).toBe(2)
    expect(service.history().items[0]?.reason).toBe('preferences')
    service.stop()
  })

  it('keeps idempotent writes and records reconciled revisions in history', async () => {
    const now = 100
    let model = vi.fn(async () => ({ sections: [] }))
    const { service } = serviceWith(
      () => model,
      () => now
    )
    const memory = addUserMemory('one', 'Style', 'Keep the tone practical')
    model = vi.fn(async () => ({
      sections: [
        { id: 'preferences', items: [{ text: 'Keep the tone practical', sources: [memory.id] }] }
      ]
    }))
    service.setModel(() => model)
    service.start()
    await vi.waitFor(() => expect(service.view().markdown).toContain('Keep the tone practical'))
    expect(service.view().revision).toBe(1)
    service.refreshNow()
    await vi.waitFor(() => expect(model).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    expect(service.view().revision).toBe(1)
    f.store.apply(f.desktop, 'forget', {
      action: 'forget',
      id: memory.id,
      revision: memory.revision
    })
    expect(service.view().revision).toBe(2)
    expect(service.history().items.map((item) => item.reason)).toEqual(['reconciled', 'distilled'])
    expect(service.revision(1)?.markdown).not.toContain('Keep the tone practical')
    expect(JSON.stringify(service.revision(1))).not.toContain(memory.id)
    expect(service.revision(2)?.markdown).not.toContain('Keep the tone practical')
    await vi.waitFor(() => expect(service.view().pending).toBe(false))
    service.stop()
  })

  it('reconciles expired sources in effective reads and returns a read-only view', async () => {
    const memory = addUserMemory('one', 'Expiring', 'Use concise updates', { expiresAt: 200 })
    const hash = memoryContentHash({
      kind: 'preference',
      form: 'fact',
      content: 'Use concise updates'
    })
    f.db
      .prepare(
        `UPDATE user_profile SET manifest_json=?,revision=1,markdown=?,content_hash=? WHERE id=1`
      )
      .run(
        JSON.stringify({
          sections: [
            {
              id: 'preferences',
              items: [
                { text: 'Use concise updates', sources: [{ id: memory.id, revision: 1, hash }] }
              ]
            }
          ]
        }),
        '# User Profile\n\n## Long-Term Preferences\n- Use concise updates\n',
        hashText('# User Profile\n\n## Long-Term Preferences\n- Use concise updates\n')
      )
    expect(readEffectiveUserProfile(f.db, 150)?.markdown).toContain('Use concise updates')
    expect(readEffectiveUserProfile(f.db, 250)).toBeNull()
    const snapshot = profileInputSnapshot(f.db, 150)
    expect(snapshot.memories.length).toBe(1)
    const view = readUserProfileView(f.db, 150, { running: false, debounceMs: 1000 })
    expect(view.markdown).toContain('Use concise updates')
    expect(view.sources).toMatchObject([{ id: memory.id, status: 'active' }])
    markUserProfileForce(f.db, 150)
    expect(readWooPreferences(f.db).revision).toBe(0)
  })
})
