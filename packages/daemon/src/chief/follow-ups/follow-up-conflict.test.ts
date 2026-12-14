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
import { FollowUpsStore } from '../follow-ups-store.js'
import { callFollowUpTool } from './follow-up-mcp-tools.js'
import { FollowUpService } from './follow-up-service.js'
import { InMemoryFollowUpStateStorage } from './follow-up-state.js'

const OWNER = { kind: 'owner' } as const
const CHIEF = { kind: 'chief' } as const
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
  const store = new FollowUpsStore(paths)
  const clock = { t: Date.parse('2026-03-02T08:00:00Z') }
  const prompts: string[] = []
  let model: (prompt: string) => Promise<void> = noModelAction
  const service = new FollowUpService({
    db,
    paths,
    settings: { get: () => ({ dailyReviewEnabled: true, dailyReviewTime: '09:00' }) as never },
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
  const write = async (content: string) => {
    const snap = await store.read(CHIEF)
    await store.write(CHIEF, content, snap.version)
  }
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

const FILE = [
  '# Open',
  '',
  '## 1.4 signups and downloads',
  '- Outcome: signups open and downloads usable.',
  '- Owners: Website (page), Desktop (official build).',
  '- Status: Website says Wednesday; Desktop has not confirmed Friday build.',
  '- Next: 2026-03-02 09:00Z check Desktop reply before announcing.',
  ''
].join('\n')

describe('C11 end-to-end regressions (simulated engine, isolated data)', () => {
  it('two projects disagree on a date and one is silent: the patrol gets the file and the other side evidence, and reminds once', async () => {
    const t = await setup()
    await t.write(FILE)
    await t.service.patrol.tick() // initialize checkpoint before the work happens
    const said = t.say(
      t.a,
      'Website: signups can open Wednesday 2026-03-04, download link waits on the official build.'
    )
    // Desktop (project B) stays silent.

    t.setModel(async (prompt) => {
      const payload = JSON.parse(prompt.split('\n\n').at(-1)!)
      modelCalls(payload)
      const file = JSON.parse(
        (await callFollowUpTool(t.store, 'chief_read_follow_ups', {}))!.content[0]!.text
      )
      expect(file.content).toContain('Desktop has not confirmed')
      const next = file.content.replace(
        /- Next: .*/,
        '- Next: 2026-03-03 16:00Z ask Desktop for the build date; conflict: Website Wednesday vs Desktop unconfirmed.'
      )
      await callFollowUpTool(t.store, 'chief_update_follow_ups', {
        content: next,
        expectedVersion: file.version
      })
    })

    t.clock.t = Date.parse('2026-03-02T09:05:00Z')
    expect((await t.service.patrol.tick())?.outcome).toBe('completed')
    const payload = modelCalls.mock.calls[0]![0]
    const messages = payload.changedWork.filter((c: { kind: string }) => c.kind === 'message')
    // Direct-chat activity carries metadata only, never text.
    expect(
      payload.changedWork
        .filter((c: { kind: string; text?: string }) => c.kind === 'direct_activity')
        .every((c: { text?: string }) => c.text === undefined)
    ).toBe(true)
    expect(payload.dueItems.map((i: { id: string }) => i.id)).toEqual(['1-4-signups-and-downloads'])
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
    await t.write(FILE)
    await t.service.patrol.tick()
    t.say(t.b, 'Desktop: official build moves to next Monday.')
    const ownerText = FILE.replace(
      'Status: Website says Wednesday',
      'Status: Owner decided Thursday'
    )

    t.setModel(async () => {
      const file = JSON.parse(
        (await callFollowUpTool(t.store, 'chief_read_follow_ups', {}))!.content[0]!.text
      )
      // Owner edits the file in the middle of the patrol turn.
      const snap = await t.store.read(OWNER)
      expect((await t.store.write(OWNER, ownerText, snap.version)).status).toBe('saved')
      const attempt = file.content.replace(
        /- Next: .*/,
        '- Next: 2026-03-09 09:00Z confirm Monday build'
      )
      const result = JSON.parse(
        (await callFollowUpTool(t.store, 'chief_update_follow_ups', {
          content: attempt,
          expectedVersion: file.version
        }))!.content[0]!.text
      )
      expect(result.status).toBe('conflict_kept_both')
    })

    t.clock.t = Date.parse('2026-03-02T09:05:00Z')
    expect((await t.service.patrol.tick())?.outcome).toBe('completed')

    const final = (await t.store.read(OWNER)).content
    expect(final.startsWith(ownerText.replace(/\n*$/, '\n'))).toBe(true) // Owner text is intact and first
    expect(final).toContain('Conflicting edit kept for review')
    expect(final).toContain('confirm Monday build') // attempt preserved, not applied silently
    // The owner's date (2026-03-02) was handled once; the attempted date was not adopted.
    t.clock.t = Date.parse('2026-03-02T15:00:00Z')
    expect(await t.service.patrol.tick()).toBeNull()
    expect(t.prompts).toHaveLength(1)
    t.database.close()
  })
})
