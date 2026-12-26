import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { buildMemoryContext } from './memory-context-builder.js'
import { memoryFixture } from './memory-fixture.test-support.js'
import {
  FileMemorySessionStateStore,
  InMemoryMemorySessionStateStore,
  MAX_TRACKED_MEMORY_EXPOSURES,
  trackMemoryRead,
  releaseMemoryTurnPolicy,
  recordTurnNativeSession,
  recordTurnNativeSessionOutcome,
  resolveMemorySessionPolicy,
  type MemorySessionStateStore
} from './memory-session-policy.js'
import type { MemoryReaderStore } from './memory-reader.js'

const roots: string[] = []
let f: ReturnType<typeof memoryFixture>

beforeEach(() => {
  f = memoryFixture()
  f.db.exec(
    `INSERT INTO threads (id, project_id, title, created_at, updated_at) VALUES
     ('thread-1','a','Thread',1,1),('woo-thread','a','Woo',1,1)`
  )
})

afterEach(() => {
  f.database.close()
  while (roots.length > 0) {
    rmSync(roots.pop()!, { recursive: true, force: true })
  }
})

const codexAgent = { engine: 'codex' as const, transport: 'codex-app-server' as const }
const handle = (nativeSessionId: string) => ({
  engine: 'codex' as const,
  transport: 'codex-app-server' as const,
  nativeSessionId
})

function insertDbHandle(
  threadId: string,
  agentId: string,
  nativeSessionId: string,
  updatedAt = Date.now()
) {
  f.db
    .prepare(
      `INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
       VALUES (?, ?, 'codex-app-server', 'codex', ?, ?)
       ON CONFLICT(thread_id, agent_id) DO UPDATE SET
         native_session_id = excluded.native_session_id, updated_at = excluded.updated_at`
    )
    .run(threadId, agentId, nativeSessionId, updatedAt)
}

function agentNote(operationId = 'note') {
  return f.store.apply(f.local, operationId, {
    action: 'create',
    source: 'manual',
    draft: {
      title: 'Alpha release note',
      content: 'ALPHA_SECRET content',
      kind: 'knowledge',
      form: 'note',
      projectId: 'a'
    }
  })
}

function projectPolicyInput(
  stateStore: MemorySessionStateStore,
  overrides: Partial<Parameters<typeof resolveMemorySessionPolicy>[0]> = {}
) {
  return {
    db: f.db,
    stateStore,
    reader: f.store,
    threadId: 'thread-1',
    agentId: 'local',
    agent: codexAgent,
    audience: { kind: 'project-agent' as const, projectId: 'a', agentId: 'local' },
    actor: f.local,
    exposures: [],
    memoryEpoch: f.store.epoch(),
    profileVersion: null,
    allowLegacyHandle: true,
    now: () => 100,
    ...overrides
  }
}

describe('memory session policy review regressions', () => {
  it('D1 accumulates exposures across resumed turns and invalidates after forget', async () => {
    const stateStore = new InMemoryMemorySessionStateStore()
    const note = agentNote()
    const first = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'one',
        exposures: [{ id: note.id, revision: note.revision }]
      })
    )
    expect(first.resumeHandle).toBeUndefined()
    await recordTurnNativeSession('one', 'session')

    const second = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'two',
        legacyResumeHandle: handle('session'),
        exposures: []
      })
    )
    expect(second.resumeHandle?.nativeSessionId).toBe('session')
    await recordTurnNativeSession('two', 'session')

    f.store.apply(f.local, 'forget', {
      action: 'forget',
      id: note.id,
      revision: note.revision
    })
    const third = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'three',
        legacyResumeHandle: handle('session'),
        exposures: []
      })
    )
    expect(third.resumeHandle).toBeUndefined()
    expect(third.forkAllowed).toBe(false)
    expect(third.replayFloor).not.toBeNull()
  })

  it('D2 fails closed on truncated state file and never treats unreadable tracking as legacy', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-state-'))
    roots.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    mkdirSync(paths.rootDir, { recursive: true })
    writeFileSync(join(paths.rootDir, 'memory-session-state.json'), '{"version":1,"threads":')
    const store = new FileMemorySessionStateStore(paths)
    insertDbHandle('thread-1', 'local', 'legacy-session')
    const decision = await resolveMemorySessionPolicy(
      projectPolicyInput(store, {
        legacyResumeHandle: handle('legacy-session'),
        turnKey: 'corrupt'
      })
    )
    expect(decision.resumeHandle).toBeUndefined()
    expect(decision.forkAllowed).toBe(false)
    expect(decision.replayFloor).not.toBeNull()
    await expect(
      store.write('thread-1', 'local', { replayFloor: null, sessions: {} })
    ).rejects.toThrow()
  })

  it('D1 accumulates exposures across grant revocation, expiry, restart and exposure bound', async () => {
    const stateStore = new InMemoryMemorySessionStateStore()
    const shared = f.store.apply(f.desktop, 'shared-note', {
      action: 'create',
      source: 'manual',
      draft: {
        title: 'Shared note',
        content: 'SHARED_SECRET',
        kind: 'knowledge',
        form: 'note',
        projectId: 'a'
      }
    })
    f.store.apply(f.desktop, 'shared-grant', {
      action: 'grant',
      id: shared.id,
      revision: shared.revision,
      target: { audience: 'project', projectId: 'a' }
    })
    await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'shared-one',
        exposures: [{ id: shared.id, revision: shared.revision + 1, shared: true }]
      })
    )
    await recordTurnNativeSession('shared-one', 'session')
    const sharedResume = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'shared-two',
        legacyResumeHandle: handle('session')
      })
    )
    expect(sharedResume.resumeHandle?.nativeSessionId).toBe('session')
    await recordTurnNativeSession('shared-two', 'session')
    f.store.apply(
      { role: 'desktop', subject: { ownerType: 'user', ownerId: 'local' } },
      'shared-revoke',
      {
        action: 'revoke',
        id: shared.id,
        revision: shared.revision + 1,
        target: { audience: 'project', projectId: 'a' }
      }
    )
    const revoked = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'shared-three',
        legacyResumeHandle: handle('session')
      })
    )
    expect(revoked.resumeHandle).toBeUndefined()
    expect(revoked.forkAllowed).toBe(false)
    expect(revoked.replayFloor).not.toBeNull()

    f.at(100)
    const expiring = f.store.apply(f.local, 'expiring-note', {
      action: 'create',
      source: 'manual',
      draft: {
        title: 'Expiring note',
        content: 'EXPIRING_SECRET',
        kind: 'knowledge',
        form: 'note',
        projectId: 'a',
        expiresAt: 150
      }
    })
    const expiryStore = new InMemoryMemorySessionStateStore()
    await resolveMemorySessionPolicy(
      projectPolicyInput(expiryStore, {
        turnKey: 'expiry-one',
        exposures: [{ id: expiring.id, revision: expiring.revision }]
      })
    )
    await recordTurnNativeSession('expiry-one', 'expiry-session')
    const expiryResume = await resolveMemorySessionPolicy(
      projectPolicyInput(expiryStore, {
        turnKey: 'expiry-two',
        legacyResumeHandle: handle('expiry-session'),
        now: () => 100
      })
    )
    expect(expiryResume.resumeHandle?.nativeSessionId).toBe('expiry-session')
    await recordTurnNativeSession('expiry-two', 'expiry-session')
    f.at(200)
    const expired = await resolveMemorySessionPolicy(
      projectPolicyInput(expiryStore, {
        turnKey: 'expiry-three',
        legacyResumeHandle: handle('expiry-session'),
        now: () => 200
      })
    )
    expect(expired.resumeHandle).toBeUndefined()
    expect(expired.forkAllowed).toBe(false)
    expect(expired.replayFloor).not.toBeNull()

    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-state-restart-'))
    roots.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const fileStore = new FileMemorySessionStateStore(paths)
    const restartNote = agentNote('restart-note')
    await resolveMemorySessionPolicy(
      projectPolicyInput(fileStore, {
        turnKey: 'restart-one',
        exposures: [{ id: restartNote.id, revision: restartNote.revision }]
      })
    )
    await recordTurnNativeSession('restart-one', 'restart-session')
    const restartedStore = new FileMemorySessionStateStore(paths)
    const restartedResume = await resolveMemorySessionPolicy(
      projectPolicyInput(restartedStore, {
        turnKey: 'restart-two',
        legacyResumeHandle: handle('restart-session')
      })
    )
    expect(restartedResume.resumeHandle?.nativeSessionId).toBe('restart-session')
    await recordTurnNativeSession('restart-two', 'restart-session')
    f.store.apply(f.local, 'restart-forget', {
      action: 'forget',
      id: restartNote.id,
      revision: restartNote.revision
    })
    const afterRestartForget = await resolveMemorySessionPolicy(
      projectPolicyInput(restartedStore, {
        turnKey: 'restart-three',
        legacyResumeHandle: handle('restart-session')
      })
    )
    expect(afterRestartForget.resumeHandle).toBeUndefined()
    expect(afterRestartForget.forkAllowed).toBe(false)
    expect(afterRestartForget.replayFloor).not.toBeNull()

    const boundStore = new InMemoryMemorySessionStateStore()
    const exposures = Array.from({ length: MAX_TRACKED_MEMORY_EXPOSURES }, (_, index) => ({
      id: `bound-${index}`,
      revision: 1
    }))
    await boundStore.write('thread-1', 'local', {
      replayFloor: null,
      sessions: {
        'project-agent:a:local': {
          nativeSessionId: 'bound-session',
          transport: 'codex-app-server',
          engine: 'codex',
          audienceKey: 'project-agent:a:local',
          memoryEpoch: 0,
          exposures,
          profileVersion: null,
          committedAt: 1
        }
      }
    })
    const fakeReader = {
      stillVisible: () => true,
      epoch: () => 0
    } as unknown as MemoryReaderStore
    const overflow = await resolveMemorySessionPolicy(
      projectPolicyInput(boundStore, {
        reader: fakeReader,
        turnKey: 'bound-next',
        legacyResumeHandle: handle('bound-session'),
        exposures: [{ id: 'bound-new', revision: 1 }]
      })
    )
    expect(overflow.resumeHandle).toBeUndefined()
    expect(overflow.forkAllowed).toBe(false)
    expect(overflow.replayFloor).not.toBeNull()
    expect(overflow.invalidationReason).toBe('exposure_limit')
  })

  it('D6 does not mark a failed session write committed, retries, and distinguishes no-op', async () => {
    const inner = new InMemoryMemorySessionStateStore()
    const note = agentNote('recovered-note')
    await resolveMemorySessionPolicy(
      projectPolicyInput(inner, { turnKey: 'initial', exposures: [] })
    )
    expect(await recordTurnNativeSessionOutcome('initial', 'session')).toBe('recorded')
    const beforeRetry = await inner.read('thread-1', 'local')
    const failures = { active: true, writes: 0 }
    const wrapped: MemorySessionStateStore = {
      read: (threadId, agentId) => inner.read(threadId, agentId),
      readState: (threadId, agentId) => inner.readState(threadId, agentId),
      write: async (threadId, agentId, state) => {
        failures.writes++
        if (failures.active) {
          throw new Error('disk full')
        }

        await inner.write(threadId, agentId, state)
      }
    }
    await resolveMemorySessionPolicy(
      projectPolicyInput(wrapped, {
        turnKey: 'recovered',
        legacyResumeHandle: handle('session'),
        exposures: [{ id: note.id, revision: note.revision }]
      })
    )
    expect(await recordTurnNativeSessionOutcome('recovered', 'session')).toBe('failed')
    expect(await inner.read('thread-1', 'local')).toEqual(beforeRetry)
    failures.active = false
    expect(await recordTurnNativeSessionOutcome('recovered', 'session')).toBe('recorded')
    const writesAfterRecovery = failures.writes
    expect(await recordTurnNativeSessionOutcome('recovered', 'session')).toBe('unchanged')
    expect(failures.writes).toBe(writesAfterRecovery)
    expect(await recordTurnNativeSessionOutcome('missing', 'session')).toBe('skipped')
    f.store.apply(f.local, 'recovered-forget', {
      action: 'forget',
      id: note.id,
      revision: note.revision
    })
    const invalidated = await resolveMemorySessionPolicy(
      projectPolicyInput(inner, {
        turnKey: 'after',
        legacyResumeHandle: handle('session')
      })
    )
    expect(invalidated.resumeHandle).toBeUndefined()
    expect(invalidated.forkAllowed).toBe(false)
    expect(invalidated.replayFloor).not.toBeNull()
  })

  it('D6 fails closed after lost exposure tracking and preserves unrelated audience records', async () => {
    const inner = new InMemoryMemorySessionStateStore()
    const note = agentNote('lost-note')
    await resolveMemorySessionPolicy(
      projectPolicyInput(inner, { turnKey: 'initial', exposures: [] })
    )
    expect(await recordTurnNativeSession('initial', 'session')).toBe(true)
    const existing = (await inner.read('thread-1', 'local'))!
    await inner.write('thread-1', 'local', {
      ...existing,
      sessions: {
        ...existing.sessions,
        'external-collaborator:a:local': {
          nativeSessionId: 'other-session',
          transport: 'codex-app-server',
          engine: 'codex',
          audienceKey: 'external-collaborator:a:local',
          memoryEpoch: 0,
          exposures: [],
          profileVersion: null,
          committedAt: 1
        }
      }
    })
    const failing: MemorySessionStateStore = {
      read: (threadId, agentId) => inner.read(threadId, agentId),
      readState: (threadId, agentId) => inner.readState(threadId, agentId),
      write: async () => {
        throw new Error('disk full')
      }
    }
    await resolveMemorySessionPolicy(
      projectPolicyInput(failing, {
        turnKey: 'lost',
        legacyResumeHandle: handle('session'),
        exposures: [{ id: note.id, revision: note.revision }]
      })
    )
    expect(await recordTurnNativeSessionOutcome('lost', 'session')).toBe('failed')
    f.store.apply(f.local, 'lost-forget', {
      action: 'forget',
      id: note.id,
      revision: note.revision
    })
    const reset = await resolveMemorySessionPolicy(
      projectPolicyInput(inner, { legacyResumeHandle: handle('session') })
    )
    expect(reset.resumeHandle).toBeUndefined()
    expect(reset.forkAllowed).toBe(false)
    expect(reset.replayFloor).not.toBeNull()
    const state = (await inner.read('thread-1', 'local'))!
    expect(state.sessions['project-agent:a:local']).toBeUndefined()
    expect(state.sessions['external-collaborator:a:local']?.nativeSessionId).toBe('other-session')
  })

  it('D7 tracks fresh sessions after missing sidecar reset and invalidates them on revocation', async () => {
    const inner = new InMemoryMemorySessionStateStore()
    const note = agentNote('fresh-note')
    insertDbHandle('thread-1', 'local', 'lost', Date.now() + 1)
    const rejected = await resolveMemorySessionPolicy(
      projectPolicyInput(inner, {
        turnKey: 'fresh1',
        legacyResumeHandle: handle('lost'),
        exposures: [{ id: note.id, revision: note.revision }]
      })
    )
    expect(rejected.resumeHandle).toBeUndefined()
    expect(rejected.forkAllowed).toBe(false)
    expect(rejected.replayFloor).not.toBeNull()
    insertDbHandle('thread-1', 'local', 'fresh1', Date.now() + 2)
    expect(await recordTurnNativeSessionOutcome('fresh1', 'fresh1')).toBe('recorded')
    insertDbHandle('thread-1', 'local', 'fresh2', Date.now() + 2)
    const resumed = await resolveMemorySessionPolicy(
      projectPolicyInput(inner, {
        turnKey: 'fresh2',
        legacyResumeHandle: handle('fresh1')
      })
    )
    expect(resumed.resumeHandle?.nativeSessionId).toBe('fresh1')
    expect(await recordTurnNativeSessionOutcome('fresh2', 'fresh2')).toBe('recorded')
    const latest = await resolveMemorySessionPolicy(
      projectPolicyInput(inner, { legacyResumeHandle: handle('fresh2') })
    )
    expect(latest.resumeHandle?.nativeSessionId).toBe('fresh2')
    f.store.apply(f.local, 'fresh-forget', {
      action: 'forget',
      id: note.id,
      revision: note.revision
    })
    const revoked = await resolveMemorySessionPolicy(
      projectPolicyInput(inner, { legacyResumeHandle: handle('fresh2') })
    )
    expect(revoked.resumeHandle).toBeUndefined()
    expect(revoked.resumeHandle?.nativeSessionId).not.toBe('lost')
    expect(revoked.forkAllowed).toBe(false)
    expect(revoked.replayFloor).not.toBeNull()
  })

  it('D2 fails closed when the sidecar disappears after tracking a session', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-state-missing-'))
    roots.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const store = new FileMemorySessionStateStore(paths)
    const note = agentNote()
    const first = await resolveMemorySessionPolicy(
      projectPolicyInput(store, {
        turnKey: 'one',
        exposures: [{ id: note.id, revision: note.revision }]
      })
    )
    expect(first.resumeHandle).toBeUndefined()
    await recordTurnNativeSession('one', 'session')
    insertDbHandle('thread-1', 'local', 'session', Date.now())
    rmSync(store.file, { force: true })

    const second = await resolveMemorySessionPolicy(
      projectPolicyInput(store, {
        turnKey: 'two',
        legacyResumeHandle: handle('session')
      })
    )
    expect(second.resumeHandle).toBeUndefined()
    expect(second.forkAllowed).toBe(false)
    expect(second.replayFloor).not.toBeNull()
  })

  it('D2 rejects malformed exposure arrays, failed persistence and preserves unrelated tracked state', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-state-malformed-'))
    roots.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    mkdirSync(paths.rootDir, { recursive: true })
    const file = join(paths.rootDir, 'memory-session-state.json')
    const malformed = JSON.stringify({
      version: 1,
      threads: {
        'thread-1\u0000local': {
          replayFloor: null,
          sessions: {
            'project-agent:a:local': {
              nativeSessionId: 'session',
              transport: 'codex-app-server',
              engine: 'codex',
              audienceKey: 'project-agent:a:local',
              memoryEpoch: 0,
              exposures: [{ id: 'bad', revision: 'not-a-number' }],
              profileVersion: null,
              committedAt: 1
            }
          }
        }
      }
    })
    writeFileSync(file, malformed)
    const store = new FileMemorySessionStateStore(paths)
    expect(await store.readState('thread-1', 'local')).toMatchObject({ kind: 'damaged' })
    insertDbHandle('thread-1', 'local', 'session')
    const malformedDecision = await resolveMemorySessionPolicy(
      projectPolicyInput(store, {
        turnKey: 'malformed',
        legacyResumeHandle: handle('session')
      })
    )
    expect(malformedDecision.resumeHandle).toBeUndefined()
    expect(malformedDecision.forkAllowed).toBe(false)
    expect(malformedDecision.replayFloor).not.toBeNull()
    await expect(
      store.write('thread-1', 'local', { replayFloor: null, sessions: {} })
    ).rejects.toThrow()
    expect(readFileSync(file, 'utf8')).toBe(malformed)

    const inner = new InMemoryMemorySessionStateStore()
    const note = agentNote('failing-note')
    await inner.write('thread-1', 'local', {
      replayFloor: null,
      sessions: {
        'project-agent:a:local': {
          nativeSessionId: 'failing-session',
          transport: 'codex-app-server',
          engine: 'codex',
          audienceKey: 'project-agent:a:local',
          memoryEpoch: 1,
          exposures: [{ id: note.id, revision: note.revision }],
          profileVersion: null,
          committedAt: 1
        }
      }
    })
    const failingStore: MemorySessionStateStore = {
      read: (threadId, agentId) => inner.read(threadId, agentId),
      readState: (threadId, agentId) => inner.readState(threadId, agentId),
      write: async () => {
        throw new Error('disk unavailable')
      }
    }
    f.store.apply(f.local, 'failing-forget', {
      action: 'forget',
      id: note.id,
      revision: note.revision
    })
    const failed = await resolveMemorySessionPolicy(
      projectPolicyInput(failingStore, {
        turnKey: 'failing',
        legacyResumeHandle: handle('failing-session')
      })
    )
    expect(failed.resumeHandle).toBeUndefined()
    expect(failed.forkAllowed).toBe(false)
    expect(failed.replayFloor).not.toBeNull()
    expect(failed.invalidated).toBe(true)
  })

  it('D2 keeps verified legacy sessions and per-audience internal Woo sessions isolated', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-memory-state-legacy-'))
    roots.push(root)
    const paths = resolveCowooPaths(join(root, '.cowoo'))
    const store = new FileMemorySessionStateStore(paths)
    insertDbHandle('thread-1', 'local', 'verified-legacy', 1)
    const legacy = await resolveMemorySessionPolicy(
      projectPolicyInput(store, {
        turnKey: 'legacy',
        legacyResumeHandle: handle('verified-legacy')
      })
    )
    expect(legacy.resumeHandle?.nativeSessionId).toBe('verified-legacy')

    const isolated = new InMemoryMemorySessionStateStore()
    await isolated.write('woo-thread', 'global', {
      replayFloor: null,
      sessions: {
        'woo-owner': {
          nativeSessionId: 'owner-session',
          transport: 'codex-app-server',
          engine: 'codex',
          audienceKey: 'woo-owner',
          memoryEpoch: 0,
          exposures: [],
          profileVersion: null,
          committedAt: 1
        },
        'woo-patrol:': {
          nativeSessionId: 'patrol-session',
          transport: 'codex-app-server',
          engine: 'codex',
          audienceKey: 'woo-patrol:',
          memoryEpoch: 0,
          exposures: [],
          profileVersion: null,
          committedAt: 2
        }
      }
    })
    const owner = await resolveMemorySessionPolicy({
      db: f.db,
      stateStore: isolated,
      reader: f.store,
      threadId: 'woo-thread',
      agentId: 'global',
      agent: codexAgent,
      audience: { kind: 'woo-owner' },
      actor: f.woo,
      exposures: [],
      memoryEpoch: 0,
      profileVersion: null,
      legacyResumeHandle: handle('patrol-session'),
      allowLegacyHandle: true,
      now: () => 100
    })
    expect(owner.resumeHandle?.nativeSessionId).toBe('owner-session')
    expect(owner.invalidated).toBe(false)
  })

  it('D2 rejects a stale or replaced DB session handle', async () => {
    const stateStore = new InMemoryMemorySessionStateStore()
    const note = agentNote()
    await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'one',
        exposures: [{ id: note.id, revision: note.revision }]
      })
    )
    await recordTurnNativeSession('one', 'session-1')
    const decision = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, {
        turnKey: 'two',
        legacyResumeHandle: handle('session-2')
      })
    )
    expect(decision.resumeHandle).toBeUndefined()
    expect(decision.forkAllowed).toBe(false)
    expect(decision.replayFloor).not.toBeNull()
  })

  it('D5 preserves project authorization context for Woo owner exposures', async () => {
    const note = f.store.apply(f.a, 'alpha-note', {
      action: 'create',
      source: 'manual',
      draft: {
        title: 'Shared alpha note',
        content: 'ALPHA_SHARED_SECRET',
        kind: 'knowledge',
        form: 'note',
        projectId: 'a'
      }
    })
    f.store.apply(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } },
      'alpha-grant',
      {
        action: 'grant',
        id: note.id,
        revision: note.revision,
        target: { audience: 'project', projectId: 'a' }
      }
    )
    const stateStore = new InMemoryMemorySessionStateStore()
    const built = await buildMemoryContext({
      reader: f.store,
      audience: { kind: 'woo-owner' },
      taskText: 'alpha note',
      projectIds: ['a'],
      now: 100
    })
    expect(built.section).toContain('ALPHA_SHARED_SECRET')
    const base = {
      db: f.db,
      stateStore,
      reader: f.store,
      threadId: 'woo-thread',
      agentId: 'global',
      agent: codexAgent,
      audience: { kind: 'woo-owner' as const },
      actor: f.woo,
      memoryEpoch: f.store.epoch(),
      profileVersion: null,
      allowLegacyHandle: true,
      now: () => 100
    }
    await resolveMemorySessionPolicy({
      ...base,
      turnKey: 'one',
      exposures: built.exposures
    })
    await recordTurnNativeSession('one', 'woo-session')
    insertDbHandle('woo-thread', 'global', 'woo-session')
    const resumed = await resolveMemorySessionPolicy({
      ...base,
      turnKey: 'two',
      legacyResumeHandle: handle('woo-session'),
      exposures: built.exposures
    })
    expect(resumed.resumeHandle?.nativeSessionId).toBe('woo-session')
    expect(resumed.invalidated).toBe(false)
  })

  it('D5 invalidates Woo owner sessions after project grant revocation and project archive', async () => {
    const notes = [
      ['a', 'alpha'],
      ['b', 'beta']
    ] as const
    const grants = notes.map(([projectId, name]) => {
      const actor = projectId === 'a' ? f.a : f.b
      const note = f.store.apply(actor, `shared-${name}`, {
        action: 'create',
        source: 'manual',
        draft: {
          title: `Shared ${name} note`,
          content: `SHARED_${name.toUpperCase()}_SECRET`,
          kind: 'knowledge',
          form: 'note',
          projectId
        }
      })
      f.store.apply(
        { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } },
        `grant-${name}`,
        {
          action: 'grant',
          id: note.id,
          revision: note.revision,
          target: { audience: 'project', projectId }
        }
      )
      return { note, projectId }
    })
    const built = await buildMemoryContext({
      reader: f.store,
      audience: { kind: 'woo-owner' },
      taskText: 'shared alpha beta note',
      projectIds: ['a', 'b'],
      now: 100
    })
    expect(built.section).toContain('SHARED_ALPHA_SECRET')
    expect(built.section).toContain('SHARED_BETA_SECRET')
    const stateStore = new InMemoryMemorySessionStateStore()
    const base = {
      db: f.db,
      stateStore,
      reader: f.store,
      threadId: 'woo-thread',
      agentId: 'global',
      agent: codexAgent,
      audience: { kind: 'woo-owner' as const },
      actor: f.woo,
      memoryEpoch: f.store.epoch(),
      profileVersion: null,
      allowLegacyHandle: true,
      now: () => 100
    }
    await resolveMemorySessionPolicy({ ...base, turnKey: 'one', exposures: built.exposures })
    await recordTurnNativeSession('one', 'woo-session')
    insertDbHandle('woo-thread', 'global', 'woo-session')
    f.store.apply(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } },
      'revoke-alpha',
      {
        action: 'revoke',
        id: grants[0]!.note.id,
        revision: grants[0]!.note.revision + 1,
        target: { audience: 'project', projectId: 'a' }
      }
    )
    const revoked = await resolveMemorySessionPolicy({
      ...base,
      turnKey: 'two',
      legacyResumeHandle: handle('woo-session'),
      exposures: built.exposures
    })
    expect(revoked.resumeHandle).toBeUndefined()
    expect(revoked.forkAllowed).toBe(false)
    expect(revoked.replayFloor).not.toBeNull()
  })

  it('D5 invalidates Woo owner sessions when a granted project is archived', async () => {
    const note = f.store.apply(f.a, 'archive-note', {
      action: 'create',
      source: 'manual',
      draft: {
        title: 'Archive alpha note',
        content: 'ARCHIVE_ALPHA_SECRET',
        kind: 'knowledge',
        form: 'note',
        projectId: 'a'
      }
    })
    f.store.apply(
      { role: 'desktop', subject: { ownerType: 'agent', ownerId: 'global' } },
      'archive-grant',
      {
        action: 'grant',
        id: note.id,
        revision: note.revision,
        target: { audience: 'project', projectId: 'a' }
      }
    )
    const built = await buildMemoryContext({
      reader: f.store,
      audience: { kind: 'woo-owner' },
      taskText: 'archive alpha note',
      projectIds: ['a'],
      now: 100
    })
    expect(built.section).toContain('ARCHIVE_ALPHA_SECRET')
    const stateStore = new InMemoryMemorySessionStateStore()
    const base = {
      db: f.db,
      stateStore,
      reader: f.store,
      threadId: 'woo-thread',
      agentId: 'global',
      agent: codexAgent,
      audience: { kind: 'woo-owner' as const },
      actor: f.woo,
      memoryEpoch: f.store.epoch(),
      profileVersion: null,
      allowLegacyHandle: true,
      now: () => 100
    }
    await resolveMemorySessionPolicy({ ...base, turnKey: 'one', exposures: built.exposures })
    await recordTurnNativeSession('one', 'woo-session')
    insertDbHandle('woo-thread', 'global', 'woo-session')
    f.db.prepare("UPDATE projects SET archived_at = 100 WHERE id = 'a'").run()
    const archived = await resolveMemorySessionPolicy({
      ...base,
      turnKey: 'two',
      legacyResumeHandle: handle('woo-session'),
      exposures: built.exposures
    })
    expect(archived.resumeHandle).toBeUndefined()
    expect(archived.forkAllowed).toBe(false)
    expect(archived.replayFloor).not.toBeNull()
  })
})

it('serializes concurrent tool reads with session initialization and refuses untracked disclosures', async () => {
  const inner = new InMemoryMemorySessionStateStore()
  let failed = false
  const stateStore: MemorySessionStateStore = {
    read: inner.read.bind(inner),
    write: async (...args) => {
      if (failed) throw new Error('unavailable')
      await inner.write(...args)
    }
  }
  const key = 'tool-reads'
  try {
    const policy = await resolveMemorySessionPolicy(
      projectPolicyInput(stateStore, { turnKey: key })
    )
    await Promise.all([
      trackMemoryRead(key, [{ id: 'first', revision: 1 }]),
      recordTurnNativeSession(key, 'session'),
      trackMemoryRead(key, [{ id: 'second', revision: 1 }]),
      trackMemoryRead(key, [{ id: 'third', revision: 1 }])
    ])
    const record = (await inner.read('thread-1', 'local'))?.sessions[policy.audienceKey]
    expect(record?.exposures.map((item) => item.id)).toEqual(['first', 'second', 'third'])
    failed = true
    await expect(trackMemoryRead(key, [{ id: 'fourth', revision: 1 }])).rejects.toThrow('conflict')
    failed = false
    await trackMemoryRead(key, [{ id: 'fourth', revision: 1 }])
    expect(
      (await inner.read('thread-1', 'local'))?.sessions[policy.audienceKey]?.exposures
    ).toHaveLength(4)
  } finally {
    releaseMemoryTurnPolicy(key)
  }
  await expect(trackMemoryRead(key, [{ id: 'fifth', revision: 1 }])).rejects.toThrow('forbidden')
})

it('does not let Woo background turns poison woo-owner replayFloor', async () => {
  const stateStore = new InMemoryMemorySessionStateStore()
  const ownerKey = 'woo-owner-1'
  try {
    await resolveMemorySessionPolicy({
      db: f.db,
      stateStore,
      reader: f.store,
      threadId: 'woo-thread',
      agentId: 'global',
      agent: codexAgent,
      audience: { kind: 'woo-owner' },
      actor: f.woo,
      exposures: [],
      memoryEpoch: f.store.epoch(),
      profileVersion: null,
      allowLegacyHandle: true,
      turnKey: ownerKey,
      now: () => 100
    })
    expect(await recordTurnNativeSession(ownerKey, 'owner-session')).toBe(true)
  } finally {
    releaseMemoryTurnPolicy(ownerKey)
  }

  for (const kind of ['woo-patrol', 'woo-briefing', 'woo-report'] as const) {
    const bgKey = `bg-${kind}`
    try {
      await resolveMemorySessionPolicy({
        db: f.db,
        stateStore,
        reader: f.store,
        threadId: 'woo-thread',
        agentId: 'global',
        agent: codexAgent,
        audience: { kind },
        actor: f.woo,
        exposures: [],
        memoryEpoch: f.store.epoch(),
        profileVersion: null,
        allowLegacyHandle: false,
        turnKey: bgKey,
        now: () => 500
      })
      expect(await recordTurnNativeSessionOutcome(bgKey, `${kind}-sid`)).toBe('skipped')
    } finally {
      releaseMemoryTurnPolicy(bgKey)
    }
  }

  const state = await stateStore.read('woo-thread', 'global')
  expect(state?.replayFloor).toBeNull()
  insertDbHandle('woo-thread', 'global', 'owner-session', 100)
  const nextOwner = await resolveMemorySessionPolicy({
    db: f.db,
    stateStore,
    reader: f.store,
    threadId: 'woo-thread',
    agentId: 'global',
    agent: codexAgent,
    audience: { kind: 'woo-owner' },
    actor: f.woo,
    exposures: [],
    memoryEpoch: f.store.epoch(),
    profileVersion: null,
    legacyResumeHandle: handle('owner-session'),
    allowLegacyHandle: true,
    now: () => 600
  })
  expect(nextOwner.invalidated).toBe(false)
  expect(nextOwner.resumeHandle?.nativeSessionId).toBe('owner-session')
})

it('blocks pre-v57 legacy resume when replayFloor is already set', async () => {
  const migration = f.db
    .prepare('SELECT applied_at FROM schema_migrations WHERE version = 57')
    .get() as { applied_at: number }
  insertDbHandle('thread-1', 'local', 'legacy-old', migration.applied_at - 10)
  const stateStore = new InMemoryMemorySessionStateStore()
  await stateStore.write('thread-1', 'local', { replayFloor: 200, sessions: {} })

  const decision = await resolveMemorySessionPolicy(
    projectPolicyInput(stateStore, {
      legacyResumeHandle: handle('legacy-old'),
      allowLegacyHandle: true,
      now: () => 300
    })
  )
  expect(decision.resumeHandle).toBeUndefined()
  expect(decision.invalidated).toBe(true)
})

it('keeps unchanged owner candidates visible for Woo and invalidates after confirmation', async () => {
  const candidate = f.store.apply(f.woo, 'cand-1', {
    action: 'create',
    source: 'inferred',
    candidate: true,
    evidence: [
      {
        threadId: 'woo-thread',
        messageId: 'm1',
        scene: 'owner-chat',
        at: 100,
        author: 'user',
        trust: 'owner'
      }
    ],
    draft: {
      title: 'Coffee preference',
      content: 'Prefers pour-over coffee',
      key: 'coffee-preference',
      kind: 'preference',
      form: 'note',
      projectId: 'a'
    }
  })
  expect(candidate.status).toBe('pending')
  const stateStore = new InMemoryMemorySessionStateStore()
  const key = 'woo-cand-read'
  try {
    await resolveMemorySessionPolicy({
      db: f.db,
      stateStore,
      reader: f.store,
      threadId: 'woo-thread',
      agentId: 'global',
      agent: codexAgent,
      audience: { kind: 'woo-owner' },
      actor: f.woo,
      exposures: [],
      memoryEpoch: f.store.epoch(),
      profileVersion: null,
      allowLegacyHandle: true,
      turnKey: key,
      now: () => 100
    })
    await trackMemoryRead(key, [{ id: candidate.id, revision: candidate.revision, projectId: 'a' }])
    await recordTurnNativeSession(key, 'woo-cand-sid')
  } finally {
    releaseMemoryTurnPolicy(key)
  }

  insertDbHandle('woo-thread', 'global', 'woo-cand-sid', 100)
  const unchanged = await resolveMemorySessionPolicy({
    db: f.db,
    stateStore,
    reader: f.store,
    threadId: 'woo-thread',
    agentId: 'global',
    agent: codexAgent,
    audience: { kind: 'woo-owner' },
    actor: f.woo,
    exposures: [],
    memoryEpoch: f.store.epoch(),
    profileVersion: null,
    legacyResumeHandle: handle('woo-cand-sid'),
    allowLegacyHandle: true,
    now: () => 200
  })
  expect(unchanged.invalidated).toBe(false)
  expect(unchanged.resumeHandle?.nativeSessionId).toBe('woo-cand-sid')

  f.store.apply(
    { role: 'desktop', subject: { ownerType: 'user', ownerId: 'local' } },
    'cand-confirm',
    { action: 'confirm', id: candidate.id, revision: candidate.revision }
  )
  const confirmed = await resolveMemorySessionPolicy({
    db: f.db,
    stateStore,
    reader: f.store,
    threadId: 'woo-thread',
    agentId: 'global',
    agent: codexAgent,
    audience: { kind: 'woo-owner' },
    actor: f.woo,
    exposures: [],
    memoryEpoch: f.store.epoch(),
    profileVersion: null,
    allowLegacyHandle: true,
    now: () => 300
  })
  expect(confirmed.invalidated).toBe(true)
  expect(confirmed.resumeHandle).toBeUndefined()
})

it('preserves null replayFloor on copyBranchState and writes >= nowMs on exposure overflow', async () => {
  const mem = new InMemoryMemorySessionStateStore()
  await mem.write('src', 'a1', { replayFloor: null, sessions: {} })
  await mem.copyBranchState('src', 'dst')
  expect((await mem.read('dst', 'a1'))?.replayFloor).toBeNull()

  const root = mkdtempSync(join(tmpdir(), 'cowoo-branch-floor-'))
  roots.push(root)
  const fileStore = new FileMemorySessionStateStore(resolveCowooPaths(root))
  await fileStore.write('src', 'a1', { replayFloor: null, sessions: {} })
  await fileStore.copyBranchState('src', 'dst')
  expect((await fileStore.read('dst', 'a1'))?.replayFloor).toBeNull()

  const overflowStore = new InMemoryMemorySessionStateStore()
  const exposures = Array.from({ length: MAX_TRACKED_MEMORY_EXPOSURES + 1 }, (_, i) => ({
    id: `m-${i}`,
    revision: 1
  }))
  const key = 'overflow-turn'
  try {
    await resolveMemorySessionPolicy(
      projectPolicyInput(overflowStore, {
        turnKey: key,
        exposures,
        now: () => 900
      })
    )
    expect(await recordTurnNativeSessionOutcome(key, 'overflow-sid')).toBe('failed')
  } finally {
    releaseMemoryTurnPolicy(key)
  }
  expect((await overflowStore.read('thread-1', 'local'))?.replayFloor).toBeGreaterThanOrEqual(900)
})
