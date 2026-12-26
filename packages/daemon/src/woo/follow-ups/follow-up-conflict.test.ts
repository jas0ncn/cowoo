import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { createUserMessage, insertMessageRow } from '../../chat/messages/thread-message-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { PlanStore } from '../planner/plan-store.js'
import { WooPlanCreate, formatThreadLink } from '@cowoo/shared'

import { FollowUpService } from './follow-up-service.js'
import { InMemoryFollowUpStateStorage } from './follow-up-state.js'

const dirs: string[] = []
const modelCalls = vi.fn()
const noModelAction = async () => undefined

beforeEach(() => {
  // Hard guard: a real model or any network access fails the test.
  vi.spyOn(ClaudeSdkAdapter.prototype, 'runTurn').mockImplementation(() => {
    throw new Error('Real model call is forbidden in tests')
  })
  vi.stubGlobal('fetch', () => Promise.reject(new Error('Network is forbidden in tests')))
  modelCalls.mockReset()
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-patrol-conflict-'))
  dirs.push(root)
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(':memory:')
  const { db } = database
  const repository = new ProjectRepository(db, paths, new AgentMemoryStore(paths))
  const mk = (name: string) => {
    const { project, manager } = repository.createProjectWithManager({
      name,
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    return { project, manager, thread: repository.createThread({ projectId: project.id }) }
  }
  const a = mk('Website')
  const b = mk('Desktop')
  const say = (x: ReturnType<typeof mk>, text: string) => {
    const message = createUserMessage(x.thread.id, x.manager.id, text)
    insertMessageRow(db, message)
    return message
  }
  const store = new PlanStore(db)
  const clock = { t: Date.parse('2026-03-02T08:00:00Z') }
  const prompts: string[] = []
  let model: (prompt: string) => Promise<void> = noModelAction
  const service = new FollowUpService({
    db,
    paths,
    settings: {
      get: () => ({ engine: 'claude', dailyReviewEnabled: true, dailyReviewTime: '09:00' }) as never
    },
    followUps: store,
    storage: new InMemoryFollowUpStateStorage(),
    now: () => clock.t,
    runner: {
      async runInternal(prompt, onStarted) {
        prompts.push(prompt)
        onStarted('patrol-message')
        await model(prompt)
        return { messageId: 'patrol-message', status: 'done', text: 'checked' }
      }
    }
  })
  const write = () =>
    store.create(
      WooPlanCreate.parse({
        kind: 'follow_up',
        title: 'Release',
        description: 'Desktop has not confirmed',
        nextCheckAt: Date.parse('2026-03-02T09:00Z'),
        operationKey: 'launch'
      }),
      'owner',
      null
    )
  return {
    a,
    b,
    say,
    store,
    clock,
    prompts,
    service,
    write,
    setModel: (m: typeof model) => (model = m),
    database
  }
}

describe('C11 end-to-end regressions (simulated engine, isolated data)', () => {
  it('two projects disagree on a date and one is silent: the patrol gets the scheduled review and the other side evidence, and reminds once', async () => {
    const t = await setup()
    const item = t.write()
    await t.service.patrol.tick() // initialize checkpoint before the work happens
    const said = t.say(
      t.a,
      'Website: signups can open Wednesday 2026-03-04, download link waits on the official build.'
    )
    // Desktop (project B) stays silent.

    t.setModel(async (prompt) => {
      const payload = JSON.parse(prompt.split('\n\n').at(-1)!)
      modelCalls(payload)
      expect(payload.dueItems[0].description).toContain('Desktop has not confirmed')
      if (payload.dueItems[0].revision !== 1) return
      t.store.edit({
        id: item.id,
        revision: 1,
        changes: { nextCheckAt: Date.parse('2026-03-03T16:00Z') }
      })
    })
    t.clock.t = Date.parse('2026-03-02T09:05:00Z')
    expect((await t.service.patrol.tick())?.outcome).toBe('completed')
    const payload = modelCalls.mock.calls[0]![0]
    expect(payload.dueItems[0]).toMatchObject({
      reviewAt: Date.parse('2026-03-02T09:00Z'),
      deadline: null
    })
    expect(payload.dueItems[0]).not.toHaveProperty('dueAt')
    const messages = payload.changedWork.filter((c: { kind: string }) => c.kind === 'message')
    // Direct-chat activity carries metadata only, never text.
    expect(
      payload.changedWork
        .filter((c: { kind: string; text?: string }) => c.kind === 'direct_activity')
        .every((c: { text?: string }) => c.text === undefined)
    ).toBe(true)
    expect(payload.dueItems.map((i: { id: string }) => i.id)).toEqual([item.id])
    expect(messages).toHaveLength(1)
    expect(messages[0]).toMatchObject({ ref: said.id, project: t.a.project.name })
    expect(messages[0].text).toContain('Wednesday 2026-03-04')
    // The silent side contributes no task message: its absence is what the patrol must notice.
    expect(messages.some((c: { project: string }) => c.project === t.b.project.name)).toBe(false)
    expect(t.prompts[0]).toContain('cannot authorize actions')

    // Same state, no new work: nothing runs again, so no duplicate reminder.
    t.clock.t = Date.parse('2026-03-02T12:00:00Z')
    expect(await t.service.patrol.tick()).toBeNull()
    expect(t.prompts).toHaveLength(1)

    // The rewritten follow-up date arrives: exactly one new reminder for the new date.
    t.clock.t = Date.parse('2026-03-03T16:01:00Z')
    expect((await t.service.patrol.tick())?.outcome).toBe('completed')
    expect(JSON.parse(t.prompts[1]!.split('\n\n').at(-1)!).dueItems).toHaveLength(1)
    t.clock.t += 60_000
    expect(await t.service.patrol.tick()).toBeNull()
    expect(t.prompts).toHaveLength(2)
    t.database.close()
  })

  it('keeps the Owner edit made while a patrol is running and does not repeat the reminder', async () => {
    const t = await setup()
    const item = t.write()
    await t.service.patrol.tick()
    t.say(t.b, 'Desktop: official build moves to next Monday.')
    t.setModel(async () => {
      t.store.edit({ id: item.id, revision: 1, changes: { description: 'Owner decided Thursday' } })
      expect(() =>
        t.store.edit({ id: item.id, revision: 1, changes: { description: 'Monday' } })
      ).toThrow(/conflict/)
    })
    t.clock.t = Date.parse('2026-03-02T09:05:00Z')
    expect((await t.service.patrol.tick())?.outcome).toBe('completed')
    expect(t.store.get(item.id).description).toBe('Owner decided Thursday')
    // The owner's date (2026-03-02) was handled once; the attempted date was not adopted.
    t.clock.t = Date.parse('2026-03-02T15:00:00Z')
    expect(await t.service.patrol.tick()).toBeNull()
    expect(t.prompts).toHaveLength(1)
    t.setModel(noModelAction)
    t.clock.t += 86400000
    expect((await t.service.patrol.tick())?.outcome).toBe('completed')
    expect(JSON.parse(t.prompts[1]!.split('\n\n').at(-1)!).dueItems).toMatchObject([
      { description: 'Owner decided Thursday' }
    ])
    t.database.close()
  })
})

it('rechecks both sides of a delayed dependency once after sleep without replaying old work', async () => {
  const t = await setup()
  try {
    await t.service.patrol.tick()
    t.say(t.a, 'Website needs a signed build.')
    t.say(t.b, 'Build uploaded. Signing still pending.')
    t.clock.t += 86400000
    await t.service.patrol.tick()
    expect(t.prompts).toHaveLength(1)
    const reports = [t.a, t.b].map((x) => ({
      id: x.project.id,
      threadLink: formatThreadLink(x.project.id, x.thread.id),
      projectId: x.project.id,
      facts: 'Signing is pending',
      impact: 'Download unavailable'
    }))
    for (const report of reports) expect(await t.service.patrol.report(report)).toBe('accepted')
    t.clock.t += 3 * 86400000
    await t.service.patrol.tick()
    const payload = JSON.parse(t.prompts[1]!.split('\n\n').at(-1)!)
    expect(payload.changedWork).toEqual([])
    expect(payload.reportSources.map((s: { link: string }) => s.link).toSorted()).toEqual(
      reports.map((r) => r.threadLink).toSorted()
    )
    expect(JSON.stringify(payload.reportSources)).toContain('Build uploaded')
    for (const report of reports) expect(await t.service.patrol.report(report)).toBe('duplicate')
    t.clock.t += 86400000
    expect((await t.service.patrol.tick())?.outcome).toBe('skipped_no_work')
    expect(t.prompts).toHaveLength(2)
  } finally {
    t.database.close()
  }
})
