import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { Hono } from 'hono'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import { ProfileLearningLedger } from '../woo/profile-learning-ledger.js'
import { UserProfileStore } from '../woo/user-profile-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerWooActionRoutes } from './daemon-woo-action-routes.js'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

function setup(tier: 'owner' | 'collaborator') {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-mcp-profile-'))
  roots.push(root)
  const paths = resolveCowooPaths(root)
  const database = new CowooDatabase(paths.dbFile)
  const db = database.db
  const now = Date.now()
  db.prepare(
    `INSERT INTO messages (id, thread_id, sender_type, content, status, created_at)
     VALUES ('owner-msg', ?, 'user', 'Lead with conclusions', 'done', ?)`
  ).run(WOO_THREAD_ID, now)
  db.prepare(
    `INSERT INTO messages (id, thread_id, sender_type, sender_agent_id, content, status, created_at)
     VALUES ('turn', ?, 'agent', ?, '', 'streaming', ?)`
  ).run(WOO_THREAD_ID, WOO_AGENT_ID, now)
  db.exec(
    "INSERT INTO woo_turns (id,request_message_id,response_message_id,state) VALUES ('run','owner-msg','turn','running')"
  )
  const profile = new UserProfileStore(db)
  const caller = {
    projectId: WOO_STORAGE_PROJECT_ID,
    threadId: WOO_THREAD_ID,
    agentId: WOO_AGENT_ID,
    sourceMessageId: 'turn'
  }
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.set('principal', {
      kind: 'agent_turn',
      grant: { caller, browser: false, permissionMode: 'ask' }
    })
    await next()
  })
  registerWooActionRoutes(app, {
    db,
    profileLedger: new ProfileLearningLedger(paths, profile),
    canUseTurnConversation: () => true,
    getActiveTurnOrigin: () => ({ senderTrustTier: tier }) as never
  })
  const post = async (path: string, body: unknown) =>
    (
      await app.request(path, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' }
      })
    ).json()
  return { post, caller, profile, db }
}

describe('Woo profile learning over /api/woo/actions', () => {
  it('lists and runs learn/explain/forget for an active owner Woo turn', async () => {
    const { post, profile } = setup('owner')
    const { tools } = await post('/api/woo/actions/list', {})
    expect(tools.map((t: { name: string }) => t.name)).toEqual(
      expect.arrayContaining(['woo_learn_preference', 'woo_forget_preference'])
    )
    const learned = await post('/api/woo/learned-preferences', {
      text: 'Lead with conclusions',
      strength: 'explicit',
      oneOff: false,
      sensitive: false
    })
    expect(learned.status).toBe('recorded')
    expect((await profile.readEffective({ kind: 'woo' }))?.content).toContain(
      'Lead with conclusions'
    )
    const id = learned.entry.id
    expect(
      (await post('/api/woo/learned-preferences/evidence', { preferenceId: id })).evidenceRefs
    ).toEqual(['owner-msg'])
    await post('/api/woo/learned-preferences/removals', { preferenceId: id })
    expect((await profile.readEffective({ kind: 'woo' }))?.content ?? '').not.toContain(
      'conclusions'
    )
  })

  it('does not replace invalid historical evidence with the current request', async () => {
    const { post } = setup('owner')
    const learned = await post('/api/woo/learned-preferences', {
      text: 'Lead with conclusions',
      strength: 'explicit',
      oneOff: false,
      sensitive: false,
      messageIds: ['turn']
    })
    expect(learned.reason).toBe('no_user_evidence')
  })

  it('rejects collaborator-origin Woo turns and forged callers', async () => {
    const { post } = setup('collaborator')
    expect(await post('/api/woo/actions/list', {})).toEqual({ tools: [] })
    const denied = await post('/api/woo/learned-preferences', {
      text: 'x',
      strength: 'explicit',
      oneOff: false,
      sensitive: false,
      messageIds: ['owner-msg']
    })
    expect(denied).toHaveProperty('error')
    const forged = setup('owner')
    expect(
      await forged.post('/api/woo/actions/list', {
        caller: { ...forged.caller, sourceMessageId: 'owner-msg' }
      })
    ).toHaveProperty('error')
  })
})

it('hides and rejects preference changes during internal reports and patrols', async () => {
  const { post, db } = setup('owner')
  db.exec(
    "UPDATE messages SET turn_anchor=1 WHERE id='turn'; UPDATE woo_turns SET source_message_id='owner-msg'"
  )
  for (const query of ['SELECT 1', 'DELETE FROM woo_turns']) {
    db.exec(query)
    expect(await post('/api/woo/actions/list', {})).toEqual({ tools: [] })
    expect(
      await post('/api/woo/learned-preferences/removals', { preferenceId: 'p' })
    ).toHaveProperty('error')
  }
})
