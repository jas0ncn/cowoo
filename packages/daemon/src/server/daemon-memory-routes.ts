import { observeUser } from '../memory/profile-observations.js'
import { trackMemoryRead } from '../memory/memory-session-policy.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import {
  MEMORY_OPERATIONS,
  ObserveUserSchema,
  MemoryCorrectSchema,
  MemoryLearnSchema,
  MemoryQuerySchema,
  MemoryRevisionSchema,
  MemoryAgentEditSchema,
  WOO_AGENT_ID,
  type DaemonWsEvent,
  type MemoryView,
  type MemoryCapability
} from '@cowoo/shared'
import { MemoryError } from '../memory/memory-reader.js'
import { MemoryStore } from '../memory/memory-store.js'
import { MemorySharing } from '../memory/memory-sharing.js'
import { CandidateObservations } from '../woo/candidate-observations.js'
import { ownerFactKey, WooMemoryLearning } from '../woo/woo-memory-learning.js'
import { ProfileCorrections } from '../woo/profile-corrections.js'
import { normalizeFact, ownerRequest } from '../woo/learning-evidence.js'
import { readWooPreferences } from '../woo/woo-preferences.js'
import type { MemoryRuntime } from './daemon-memory-runtime.js'
import type { UserProfileService } from '../memory/user-profile-service.js'
import { readUserProfileView } from '../memory/user-profile-store.js'
import { readUserProfileHistory, readUserProfileRevision } from '../memory/user-profile-history.js'
import { USER_PROFILE_DEBOUNCE_MS } from '../memory/user-profile-renderer.js'
import {
  AgentMemoryStore,
  parseAgentMemoryMarkdownBundle,
  TOPIC_SLUG_PATTERN
} from '../agents/agent-memory-store.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { actorFor, desktop, type Actor } from './daemon-memory-actor.js'
import { readJsonBody } from './daemon-route-helpers.js'

type Deps = {
  db: DatabaseSync
  repository: Pick<ProjectRepository, 'getAgentById'>
  memoryStore: AgentMemoryStore
  broadcast: (event: DaemonWsEvent) => void
  memories?: MemoryStore
  growthStore?: import('../agents/agent-growth-store.js').AgentGrowthStore
  importReport?: MemoryRuntime['importReport']
  learning?: WooMemoryLearning
  observations?: CandidateObservations
  userProfile?: UserProfileService
}

function fail(c: Context, error: unknown) {
  const status =
    error instanceof MemoryError ? error.status : error instanceof z.ZodError ? 'invalid' : null
  if (!status) throw error
  return c.json(
    { status, error: status },
    { invalid: 400, forbidden: 403, not_found: 404, conflict: 409 }[status] as 400 | 403 | 404 | 409
  )
}

function query(c: Context) {
  const args: Record<string, unknown> = { ...c.req.query() }
  for (const key of ['limit', 'offset']) {
    if (typeof args[key] === 'string') {
      if (!/^\d+$/.test(args[key])) throw new MemoryError('invalid')
      args[key] = Number(args[key])
    }
  }
  return args
}

export function registerMemoryRoutes(app: Hono, deps: Deps) {
  const { db, repository, broadcast } = deps
  const store = deps.memories ?? new MemoryStore(db, Date.now, broadcast)
  const memoryStore = deps.memoryStore
  const learning = deps.learning ?? new WooMemoryLearning(db, store)
  const profile = new ProfileCorrections(db, Date.now, () => {
    deps.userProfile?.syncStructuredPreferences()
    broadcast({ kind: 'memories_changed' })
  })
  const profileView = () =>
    deps.userProfile?.view() ??
    readUserProfileView(db, Date.now(), {
      running: false,
      debounceMs: USER_PROFILE_DEBOUNCE_MS
    })
  const sharing = new MemorySharing(db, store)
  const candidates = deps.observations ?? new CandidateObservations(db, store, learning)
  function execute(
    actor: Actor,
    cap: Exclude<MemoryCapability, 'memory.observe-user'>,
    body: unknown,
    responseId: string
  ) {
    switch (cap) {
      case 'profile.get': {
        const { preferences, revision } = readWooPreferences(db)
        return { preferences, revision }
      }
      case 'profile.update':
        return profile.update(responseId, body)
      case 'memory.list':
      case 'memory.search':
      case 'memory.candidates': {
        const page = MemoryQuerySchema.parse(body)
        return cap === 'memory.candidates'
          ? candidates.suggestions(page.limit, page.offset)
          : store.list(actor, page)
      }
      case 'memory.get':
      case 'memory.explain': {
        const { id } = MemoryRevisionSchema.pick({ id: true }).parse(body)
        const item = store.get(actor, id)
        if (
          !item ||
          (!('shared' in item) && item.status === 'candidate' && actor.role !== 'desktop')
        )
          throw new MemoryError('not_found')
        return cap === 'memory.get' ? item : store.explain(actor, id)
      }
      case 'memory.learn': {
        if (actor.role === 'woo') return learning.learn(responseId, body)
        const { draft, operationId, messageIds } = MemoryLearnSchema.parse(body)
        if (
          messageIds ||
          draft.key ||
          !draft.content.trim() ||
          (actor.role === 'agent' && (draft.projectId || draft.pinned))
        )
          throw new MemoryError('invalid')
        return store.apply(actor, operationId, {
          action: 'create',
          source: actor.role === 'desktop' ? 'manual' : 'explicit',
          draft: actor.role === 'agent' ? { ...draft, projectId: actor.projectId } : draft
        })
      }
      case 'memory.correct': {
        if (actor.role === 'woo') return learning.correct(responseId, body)
        const { id, operationId, revision, patch, messageIds } = MemoryCorrectSchema.parse(body)
        if (messageIds || patch.content?.trim() === '') throw new MemoryError('invalid')
        const item = store.get(actor, id)
        if (!item || 'shared' in item || item.status !== 'active')
          throw new MemoryError('not_found')
        if (actor.role === 'agent' && (item.key || patch.pinned !== undefined))
          throw new MemoryError('forbidden')
        const replacementKey =
          actor.role === 'desktop' && item.key && patch.content
            ? ownerFactKey(patch.content)
            : undefined
        return store.apply(actor, operationId, {
          action: 'update',
          id,
          revision,
          patch,
          replacementKey
        })
      }
      case 'memory.forget': {
        const { id } = MemoryRevisionSchema.parse(body)
        if (actor.role === 'woo') {
          const text = normalizeFact(ownerRequest(db, responseId).text)
          const item = store.get(actor, id)
          if (!item || 'shared' in item || item.status !== 'active')
            throw new MemoryError('not_found')
          if (
            !['forget memory ' + id, 'forget ' + item.content, '\u5fd8\u8bb0' + item.content].some(
              (v) => normalizeFact(v) === text
            )
          )
            throw new MemoryError('forbidden')
        }
        if (actor.role !== 'agent') return learning.decide('forget', body)
        return forgetAgent(actor, body)
      }
      case 'memory.confirm':
      case 'memory.dismiss':
        return learning.decide(cap === 'memory.confirm' ? 'confirm' : 'dismiss', body)
      case 'memory.share': {
        const proposal = sharing.propose(actor, body)
        broadcast({ kind: 'memories_changed' })
        return proposal
      }
      case 'memory.unshare':
        return sharing.revoke(actor, body)
    }
  }
  function forgetAgent(actor: Actor, body: unknown) {
    const { id, revision, operationId } = MemoryRevisionSchema.parse(body)
    return store.apply(actor, operationId, { action: 'forget', id, revision })
  }

  // Literal routes must win over /:id.
  for (const [cap, method, path, schema] of MEMORY_OPERATIONS.toSorted(
    (a, b) => Number(a[2].includes(':')) - Number(b[2].includes(':'))
  )) {
    app.on(method, path, async (c) => {
      try {
        let raw: unknown = query(c)
        if (method !== 'GET') {
          const result = await readJsonBody(c)
          if (!result.ok) return result.response
          raw = result.data
        }
        const id = c.req.param('id')
        if (id !== undefined) {
          if (
            !raw ||
            typeof raw !== 'object' ||
            Array.isArray(raw) ||
            ('id' in raw && raw.id !== id)
          )
            throw new MemoryError('invalid')
          raw = { ...raw, id }
        }
        const actor = actorFor(c, db, cap)
        const principal = c.get('principal')
        if (cap === 'memory.observe-user') {
          if (principal?.kind !== 'agent_turn' || actor.role !== 'agent')
            throw new MemoryError('forbidden')
          if (observeUser(db, principal.grant.caller, ObserveUserSchema.parse(raw).habit))
            broadcast({ kind: 'memories_changed' })
          return c.json({ status: 'received' })
        }
        const result = execute(
          actor,
          cap,
          schema.parse(raw),
          principal?.kind === 'agent_turn' ? principal.grant.caller.sourceMessageId : ''
        )
        if (principal?.kind === 'agent_turn' && method === 'GET' && cap.startsWith('memory.')) {
          const { threadId, agentId, sourceMessageId } = principal.grant.caller
          const items: MemoryView[] =
            'items' in result ? result.items : 'content' in result ? [result] : []
          const records = items.map((item) => {
            const shared = 'shared' in item
            const projectId =
              actor.role === 'agent'
                ? actor.projectId
                : shared
                  ? db
                      .prepare(`SELECT g.target FROM memory_grants g LEFT JOIN projects p ON p.id=g.target
               WHERE g.memory_id=? AND (g.target='' OR (p.id IS NOT NULL AND p.archived_at IS NULL)) ORDER BY g.target LIMIT 1`)
                      .get(item.id)?.target
                  : item.projectId
            return {
              id: item.id,
              revision: item.revision,
              shared,
              ...(typeof projectId === 'string' && projectId ? { projectId } : {})
            }
          })
          await trackMemoryRead([threadId, agentId, sourceMessageId].join(':'), records)
          for (const item of items) {
            const current =
              cap === 'memory.candidates' ? store.get(desktop, item.id) : store.get(actor, item.id)
            if (current?.revision !== item.revision) throw new MemoryError('conflict')
          }
        }
        return c.json(result)
      } catch (error) {
        return fail(c, error)
      }
    })
  }

  const manage = (
    method: 'GET' | 'POST',
    path: string,
    run: (c: Context, actor: Extract<Actor, { role: 'desktop' }>, body: unknown) => unknown
  ) => {
    app.on(method, '/api/owner/' + path, async (c) => {
      if (c.get('principal')?.kind !== 'master') return c.json({ error: 'Owner only' }, 403)
      try {
        const agentId = c.req.param('agentId')
        if (agentId && (agentId === WOO_AGENT_ID || !repository.getAgentById(agentId)))
          throw new MemoryError('not_found')
        const actor = agentId
          ? { role: 'desktop' as const, subject: { ownerType: 'agent' as const, ownerId: agentId } }
          : desktop
        const body = method === 'POST' ? await readJsonBody(c) : null
        if (body && !body.ok) return body.response
        return c.json((await run(c, actor, body?.data)) as object)
      } catch (error) {
        return fail(c, error)
      }
    })
  }
  manage(
    'GET',
    'memories/import-report',
    () => deps.importReport ?? { ownerImportFailed: false, failures: [] }
  )
  manage(
    'GET',
    'memories/receipt',
    () =>
      [learning.recent(), profile.recent()].toSorted(
        (a, b) => (b?.expiresAt ?? 0) - (a?.expiresAt ?? 0)
      )[0] ?? null
  )
  manage('GET', 'profile', () => profileView())
  manage('GET', 'profile/history', () => deps.userProfile?.history() ?? readUserProfileHistory(db))
  manage('GET', 'profile/history/:revision', (c) => {
    const revision = Number(c.req.param('revision'))
    if (!Number.isInteger(revision) || revision <= 0) throw new MemoryError('invalid')
    const result = deps.userProfile?.revision(revision) ?? readUserProfileRevision(db, revision)
    if (!result) throw new MemoryError('not_found')
    return result
  })
  manage('POST', 'profile/refresh', () => deps.userProfile?.refreshNow() ?? profileView())
  manage('POST', 'profile/undo', (_c, _a, b) => profile.undo(b))
  manage('POST', 'memories/undo', (_c, _a, b) => learning.undo(b))
  for (const prefix of ['memories', 'agents/:agentId/memories']) {
    manage('GET', prefix, (c, a) => store.list(a, MemoryQuerySchema.parse(query(c))))
    manage('GET', prefix + '/proposals', (_c, a) => sharing.listPending(a))
    manage('GET', prefix + '/:id/entry', (c, a) => store.get(a, c.req.param('id')!))
    manage('GET', prefix + '/:id/audience', (c, a) => sharing.audience(a, c.req.param('id')!))
    manage('POST', prefix + '/approve', (_c, a, b) => {
      const result = sharing.decide(a, b)
      broadcast({ kind: 'memories_changed' })
      return result
    })
    manage('POST', prefix + '/share', (_c, a, b) => sharing.propose(a, b))
    manage('POST', prefix + '/unshare', (_c, a, b) => sharing.revoke(a, b))
    for (const action of ['archive', 'restore'] as const)
      manage('POST', prefix + '/' + action, (_c, a, b) => {
        const { id, operationId, revision } = MemoryRevisionSchema.parse(b)
        return store.apply(a, operationId, { action, id, revision })
      })
  }
  const mutate = <T>(action: () => Promise<T>) =>
    deps.growthStore ? deps.growthStore.withAssetMutation(action) : action()
  const base = 'agents/:agentId/memories/'
  const agent = (c: Context) => repository.getAgentById(c.req.param('agentId')!)!
  manage('POST', base + 'forget', (_c, a, b) => forgetAgent(a, b))
  manage('GET', base + 'export', (c) => memoryStore.exportMarkdown(agent(c)))
  manage('POST', base + 'import', (c, _a, b) => {
    try {
      parseAgentMemoryMarkdownBundle(b)
    } catch {
      throw new MemoryError('invalid')
    }
    return mutate(() => memoryStore.importMarkdown(agent(c), b))
  })
  manage('GET', base + 'entries/:key', async (c) => {
    const key = c.req.param('key')!
    if (key !== 'index' && !TOPIC_SLUG_PATTERN.test(key)) throw new MemoryError('invalid')
    const target = agent(c)
    const snapshot = await memoryStore.readEntrySnapshot(target, key)
    return key === 'index'
      ? { ...snapshot, topics: await memoryStore.listTopics(target) }
      : snapshot
  })
  manage('POST', base + 'edit', async (c, _a, b) => {
    const { key, content, expectedRevision } = MemoryAgentEditSchema.parse(b)
    if (key !== 'index' && !TOPIC_SLUG_PATTERN.test(key)) throw new MemoryError('invalid')
    const options = { expectedRevision, ownerEdit: true }
    const target = agent(c)
    return mutate(async () => {
      if (key === 'index') await memoryStore.writeMemoryIndex(target, content, options)
      else await memoryStore.writeTopicMemory(target, key, content, options)
      return memoryStore.readEntrySnapshot(target, key)
    })
  })
}
