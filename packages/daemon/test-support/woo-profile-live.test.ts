import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { applyChoices, chooseVisibility } from '../src/memory/profile-choices.js'
import { memoryFixture } from '../src/memory/memory-fixture.test-support.js'
import { UserProfileService } from '../src/memory/user-profile-service.js'
import { WooLookBack } from '../src/woo/woo-look-back.js'
import { profileReviewModel, reviewModel } from '../src/woo/woo-look-back-engine.js'
import { readTurnProfile } from '../src/woo/user-profile-injection.js'

// Explicit opt-in: runs the selected CLI against synthetic evidence using its local login.
const enabled = process.env.COWOO_PROFILE_LIVE?.split(',') ?? []
for (const engine of ['claude', 'codex', 'opencode', 'pi'] as const) {
  function configured(factory: typeof profileReviewModel) {
    const defaults = createDefaultEngineCliSettings()
    return factory(
      { engineSettingsStore: { get: (key) => defaults[key] } },
      {
        engine,
        model: process.env['COWOO_PROFILE_MODEL_' + engine.toUpperCase()] || null,
        permissionMode: 'full-access',
        reasoning: null,
        dailyReviewEnabled: false,
        dailyReviewTime: '08:00',
        projectDirectory: '/'
      }
    )
  }
  it.runIf(enabled.includes(engine))(
    'writes a short private letter once per snapshot with ' + engine,
    async () => {
      const f = memoryFixture()
      const model = vi.fn(configured(reviewModel)!)
      const service = new UserProfileService({
        db: f.db,
        memories: f.store,
        model: () => undefined
      })
      service.letter.model = () => model
      try {
        f.db.prepare('UPDATE woo_preferences SET preferences_json=?').run(
          JSON.stringify({
            name: 'Alex',
            about: 'PRIVATE_INTRO',
            workStyle: 'builder',
            temperament: 'curious',
            replyFormat: 'summary',
            tone: 'warm'
          })
        )
        const view = service.view()
        view.manifest.sections = [
          {
            id: 'preferences',
            items: [
              {
                text: 'Show a prototype before polishing the design.',
                sources: [{ id: 'preview', revision: 1, hash: 'a'.repeat(64) }],
                origin: 'explicit',
                confidence: 1,
                visibility: 'woo',
                lastConfirmedAt: null
              }
            ]
          }
        ]
        const read = () => service.letter.read(f.db, view, 'zh-CN', Date.now())
        expect(read().composing).toBe(true)
        await vi.waitFor(() => expect(read().composing).toBe(false), {
          timeout: 65000,
          interval: 250
        })
        expect(read().letter?.opening).toMatch(/\p{Script=Han}/u)
        expect(model).toHaveBeenCalledOnce()
        expect(model.mock.calls[0]![0]).not.toContain('PRIVATE_INTRO')
      } finally {
        service.stop()
        f.database.close()
      }
    },
    70000
  )
  it.runIf(enabled.includes(engine))(
    'reviews synthetic history privately and proposes a grounded habit with ' + engine,
    async () => {
      const f = memoryFixture()
      const model = vi.fn(configured(reviewModel)!)
      const job = new WooLookBack(
        f.db,
        f.store,
        { readIdentity: async () => 'Coordinate release reviews' },
        () => model,
        () => {}
      )
      try {
        const requests = [
          'For each release, please provide a short checklist.',
          'I prefer short release checklists rather than prose.',
          'Always summarize a release with a concise checklist.',
          'My usual release format is a short checklist.'
        ]
        requests.forEach((content, i) => {
          f.db
            .prepare(
              'INSERT INTO threads(id,project_id,title,created_at,updated_at) VALUES(?,?,?,1,1)'
            )
            .run('release' + i, i % 2 ? 'a' : 'b', 'Release review preferences ' + i)
          f.db
            .prepare(
              "INSERT INTO messages(id,thread_id,sender_type,content,status,created_at) VALUES(?,?,'user',?,'done',1)"
            )
            .run('request' + i, 'release' + i, content)
        })
        job.choose(true)
        await vi.waitFor(() => expect(job.status()).not.toBe('running'), {
          timeout: 125000,
          interval: 250
        })
        expect(job.status()).toBe('completed')
        expect(model).toHaveBeenCalledTimes(2)
        expect(
          f.store
            .list(f.desktop, { status: 'candidate' })
            .items.some((item) => /check.?list/i.test(item.content))
        ).toBe(true)
        expect(f.store.list(f.desktop).items).toHaveLength(0)
      } finally {
        job.stop()
        f.database.close()
      }
    },
    130000
  )
  it.runIf(enabled.includes(engine))(
    'distills, injects and forgets a synthetic preference with ' + engine,
    async () => {
      const f = memoryFixture()
      const run = configured(profileReviewModel)
      const model = vi.fn(run!)
      const service = new UserProfileService({ db: f.db, memories: f.store, model: () => model })
      try {
        expect(run).toBeDefined()
        const source = f.store.apply(f.desktop, 'example', {
          action: 'create',
          source: 'manual',
          draft: {
            kind: 'preference',
            form: 'fact',
            title: 'Reviews',
            content: 'Always include a short checklist when reviewing a release.'
          }
        })
        f.store.setMutationObserver((m) => service.onMemoryMutation(m))
        service.start()
        await vi.waitFor(
          () => expect(service.view().lastError || !service.view().pending).toBeTruthy(),
          { timeout: 125000, interval: 250 }
        )
        const view = service.view()
        expect(view.lastError).toBeNull()
        expect(model).toHaveBeenCalledTimes(1)
        const read = () =>
          readTurnProfile(f.db, undefined, true, { audience: { kind: 'woo-owner' } })
        expect((await read()).profileExposures).toEqual([{ id: source.id, revision: 1 }])
        const local = () =>
          readTurnProfile(f.db, undefined, false, {
            audience: { kind: 'project-agent', projectId: 'a', agentId: 'local' }
          })
        const shared = applyChoices(f.db, view)
        const item = shared.manifest.sections.flatMap((section) => section.items)[0]!
        expect((await local()).userProfileSection).toBeNull()
        chooseVisibility(f.db, shared, {
          operationId: 'share',
          sharingVersion: shared.sharingVersion,
          subject: item.subject,
          revision: view.revision,
          visibility: 'team'
        })
        expect((await local()).userProfileSection).toContain(item.text)
        expect((await local()).profileExposures).toEqual([])
        f.store.apply(f.desktop, 'forget', { action: 'forget', id: source.id, revision: 1 })
        expect((await read()).profileExposures).toEqual([])
        expect((await local()).userProfileSection).toBeNull()
        expect(service.revision(view.revision)?.markdown).toBe('')
      } finally {
        service.stop()
        f.database.close()
      }
    },
    130000
  )
}
