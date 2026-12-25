import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { applyChoices, chooseVisibility } from '../src/memory/profile-choices.js'
import { memoryFixture } from '../src/memory/memory-fixture.test-support.js'
import { UserProfileService } from '../src/memory/user-profile-service.js'
import { profileReviewModel } from '../src/woo/woo-look-back-engine.js'
import { readTurnProfile } from '../src/woo/user-profile-injection.js'

// Explicit opt-in: runs the selected CLI against synthetic evidence using its local login.
const enabled = process.env.COWOO_PROFILE_LIVE?.split(',') ?? []
for (const engine of ['claude', 'codex', 'opencode', 'pi'] as const) {
  it.runIf(enabled.includes(engine))(
    'distills, injects and forgets a synthetic preference with ' + engine,
    async () => {
      const f = memoryFixture()
      const defaults = createDefaultEngineCliSettings()
      const run = profileReviewModel(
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
