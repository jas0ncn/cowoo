import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  formatSessionRefKey,
  mentionToken,
  type ExternalSessionSourceKind,
  type SessionTranscriptPage
} from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { createUserMessage, insertMessageRow } from '../messages/thread-message-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { ExternalSessionSettingsStore } from '../../settings/external-session-settings-store.js'
import {
  INLINE_SESSION_CHAR_THRESHOLD,
  SessionContextService,
  stripNestedReferencedSessions
} from './session-context-loader.js'
import { SessionIndexService } from './session-index-service.js'
import type {
  ExternalSessionProvider,
  RawExternalSessionRecord
} from './session-provider-contract.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function createMockProvider(
  group: 'codex' | 'cursor',
  records: RawExternalSessionRecord[],
  transcripts: Map<string, SessionTranscriptPage>,
  delayMs = 0
): ExternalSessionProvider {
  const source: ExternalSessionSourceKind = group
  return {
    group,
    sources: [source],
    async probeStatus() {
      return { available: true, paths: ['/mock'], error: null }
    },
    async listRawSessions() {
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
      return records
    },
    async readTranscript(_src, sessionId) {
      return transcripts.get(sessionId) ?? null
    },
    async searchTranscript(_src, sessionId, query) {
      const page = transcripts.get(sessionId)
      if (!page) return []
      return page.turns
        .filter((t) => t.content.toLowerCase().includes(query.toLowerCase()))
        .map((t) => ({
          turnIndex: t.index,
          role: t.role,
          snippet: t.content,
          timestamp: t.timestamp
        }))
    },
    async resolveWatchTarget() {
      return null
    }
  }
}

describe('SessionIndexService and SessionContextService', () => {
  it('ranks empty @ queries (referenced first, Top 5, excludes self) and falls back cross-project on keyword search', async () => {
    const dir = makeTempDir('cowoo-idx-')
    const repoA = join(dir, 'repo-a')
    const repoB = join(dir, 'repo-b')
    mkdirSync(repoA, { recursive: true })
    mkdirSync(repoB, { recursive: true })

    const paths = resolveCowooPaths(join(dir, '.cowoo'))
    const database = new CowooDatabase(paths.dbFile)
    const repository = new ProjectRepository(database.db, paths)
    const settingsStore = new ExternalSessionSettingsStore(paths)
    const projA = repository.createProject({
      name: 'Project A',
      repoPaths: [repoA],
      defaultWorkspaceMode: 'local'
    })
    repository.createProject({
      name: 'Project B',
      repoPaths: [repoB],
      defaultWorkspaceMode: 'local'
    })
    const agent = repository.listProjectAgents(projA.id)[0]!
    const activeThread = repository.createThread({ projectId: projA.id, title: 'Active Thread' })
    const siblingThread = repository.createThread({
      projectId: projA.id,
      title: 'Sibling Cowoo Thread'
    })
    insertMessageRow(database.db, createUserMessage(activeThread.id, agent.id, 'hi', 1000))
    insertMessageRow(
      database.db,
      createUserMessage(siblingThread.id, agent.id, 'sibling msg', 5000)
    )

    const records: RawExternalSessionRecord[] = Array.from({ length: 6 }, (_, i) => ({
      source: 'codex',
      group: 'codex',
      sessionId: `cx-${i}`,
      title: `Codex Session ${i}`,
      preview: `preview ${i}`,
      candidatePaths: [repoA],
      updatedAt: 2000 + i * 100,
      createdAt: 2000,
      turnCount: 2,
      hasArtifacts: false
    }))
    records.push({
      source: 'codex',
      group: 'codex',
      sessionId: 'cx-other',
      title: 'Unique Cross Project Topic',
      preview: 'cross',
      candidatePaths: [repoB],
      updatedAt: 9000,
      createdAt: 9000,
      turnCount: 2,
      hasArtifacts: false
    })

    const transcripts = new Map<string, SessionTranscriptPage>()
    for (const r of records) {
      transcripts.set(r.sessionId, {
        summary: {
          source: 'codex',
          group: 'codex',
          sessionId: r.sessionId,
          sessionKey: formatSessionRefKey({ source: 'codex', sessionId: r.sessionId }),
          title: r.title,
          preview: r.preview,
          cwd: r.candidatePaths[0] ?? null,
          projectId: null,
          updatedAt: r.updatedAt,
          createdAt: r.createdAt,
          turnCount: 1,
          hasArtifacts: false,
          available: true,
          archived: false
        },
        turns: [
          {
            index: 0,
            role: 'user',
            content: 'short content',
            timestamp: r.updatedAt,
            steps: [],
            truncated: false
          }
        ],
        totalTurns: 1,
        hasMoreOlder: false,
        oldestTurnIndex: 0,
        artifacts: [],
        revision: '1:10'
      })
    }

    const slowProvider = createMockProvider('cursor', [], new Map(), 500)
    const indexService = new SessionIndexService({
      db: database.db,
      paths,
      repository,
      settingsStore,
      externalProviders: [createMockProvider('codex', records, transcripts), slowProvider],
      providerTimeoutMs: 60
    })
    const contextService = new SessionContextService(database.db, indexService, settingsStore)

    // Reference cx-0 so it must sort first on empty query even though it is oldest.
    const refToken = mentionToken({ kind: 'session', path: 'codex:cx-0', name: 'Codex Session 0' })
    await contextService.validateAndRecordThreadReferences(activeThread.id, `Check ${refToken}`)

    const emptyRes = await indexService.searchSessionMentions(projA.id, {
      query: '',
      threadId: activeThread.id
    })
    expect(emptyRes.items).toHaveLength(5)
    expect(emptyRes.items[0]?.sessionId).toBe('cx-0')
    expect(emptyRes.items[0]?.referencedInThread).toBe(true)
    expect(emptyRes.items.some((i) => i.sessionId === activeThread.id)).toBe(false)

    // Keyword query falls back cross-project when < 3 local matches exist.
    const crossRes = await indexService.searchSessionMentions(projA.id, {
      query: 'Unique Cross',
      threadId: activeThread.id
    })
    expect(crossRes.items).toHaveLength(1)
    expect(crossRes.items[0]?.crossProject).toBe(true)
    expect(crossRes.items[0]?.workspaceLabel).toBe('Project B')
    database.close()
  })

  it('enforces two-tier inline vs summary, Depth=1 stripping, 5-session limit, and MCP whitelist', async () => {
    const dir = makeTempDir('cowoo-ctx-')
    const repoA = join(dir, 'repo-a')
    mkdirSync(repoA, { recursive: true })
    const paths = resolveCowooPaths(join(dir, '.cowoo'))
    const database = new CowooDatabase(paths.dbFile)
    const repository = new ProjectRepository(database.db, paths)
    const settingsStore = new ExternalSessionSettingsStore(paths)
    const proj = repository.createProject({
      name: 'Demo',
      repoPaths: [repoA],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: proj.id, title: 'Main' })

    const makePage = (id: string, body: string): SessionTranscriptPage => ({
      summary: {
        source: 'codex',
        group: 'codex',
        sessionId: id,
        sessionKey: `codex:${id}`,
        title: `Session ${id}`,
        preview: '',
        cwd: repoA,
        projectId: proj.id,
        updatedAt: Date.now(),
        createdAt: Date.now(),
        turnCount: 1,
        hasArtifacts: false,
        available: true,
        archived: false
      },
      turns: [
        {
          index: 0,
          role: 'assistant',
          content: body,
          timestamp: Date.now(),
          steps: [],
          truncated: false
        }
      ],
      totalTurns: 1,
      hasMoreOlder: false,
      oldestTurnIndex: 0,
      artifacts: [],
      revision: '1:100'
    })

    const transcripts = new Map<string, SessionTranscriptPage>([
      [
        'short-1',
        makePage(
          'short-1',
          'Real answer <referenced_session ref="codex:nested" mode="inline">nested secret</referenced_session>'
        )
      ],
      ['long-1', makePage('long-1', 'X'.repeat(INLINE_SESSION_CHAR_THRESHOLD + 500))],
      ['unreferenced', makePage('unreferenced', 'Private other session')]
    ])

    const indexService = new SessionIndexService({
      db: database.db,
      paths,
      repository,
      settingsStore,
      externalProviders: [createMockProvider('codex', [], transcripts)]
    })
    const contextService = new SessionContextService(database.db, indexService, settingsStore)

    // Depth=1 stripping check.
    expect(
      stripNestedReferencedSessions(
        'Hello <referenced_session ref="a">hidden</referenced_session> world'
      )
    ).toBe('Hello [nested session reference omitted] world')

    // Rejects > 5 unique sessions.
    const sixTokens = Array.from({ length: 6 }, (_, i) =>
      mentionToken({ kind: 'session', path: `codex:s-${i}`, name: `S${i}` })
    ).join(' ')
    await expect(
      contextService.validateAndRecordThreadReferences(thread.id, sixTokens)
    ).rejects.toThrow(/up to 5 sessions/i)

    // Rejects missing source session.
    await expect(
      contextService.validateAndRecordThreadReferences(
        thread.id,
        mentionToken({ kind: 'session', path: 'codex:deleted-99', name: 'Deleted' })
      )
    ).rejects.toThrow(/no longer available on disk/i)

    // Validates and builds inline + summary prompt blocks.
    const msg = [
      mentionToken({ kind: 'session', path: 'codex:short-1', name: 'Short' }),
      mentionToken({ kind: 'session', path: 'codex:short-1', name: 'Short' }), // duplicate deduplicated
      mentionToken({ kind: 'session', path: 'codex:long-1', name: 'Long' })
    ].join(' ')
    const recorded = await contextService.validateAndRecordThreadReferences(thread.id, msg)
    expect(recorded).toHaveLength(2)

    const injected = await contextService.buildPromptContextForMessage(thread.id, msg)
    expect(injected).toContain('mode="inline"')
    expect(injected).toContain('mode="summary"')
    expect(injected).not.toContain('nested secret')

    // MCP whitelist allows referenced sessions, blocks unreferenced and self-reads.
    const allowedRes = await contextService.executeReadSessionContext(
      { projectId: proj.id, threadId: thread.id },
      { session_ref: 'codex:short-1', mode: 'recent' }
    )
    expect(allowedRes.ok).toBe(true)

    const deniedRes = await contextService.executeReadSessionContext(
      { projectId: proj.id, threadId: thread.id },
      { session_ref: 'codex:unreferenced', mode: 'recent' }
    )
    expect(deniedRes.ok).toBe(false)

    const selfRes = await contextService.executeReadSessionContext(
      { projectId: proj.id, threadId: thread.id },
      { session_ref: `cowoo:${thread.id}`, mode: 'recent' }
    )
    expect(selfRes.ok).toBe(false)

    // Switching policy to project_search permits project-matched sessions.
    await settingsStore.update({ accessPolicy: 'project_search' })
    const projectSearchRes = await contextService.executeReadSessionContext(
      { projectId: proj.id, threadId: thread.id },
      { session_ref: 'codex:unreferenced', mode: 'recent' }
    )
    expect(projectSearchRes.ok).toBe(true)
    database.close()
  })

  it('allows reading and referencing archived Cowoo threads while rejecting deleted threads', async () => {
    const dir = makeTempDir('cowoo-arch-ctx-')
    const repoA = join(dir, 'repo-a')
    mkdirSync(repoA, { recursive: true })
    const paths = resolveCowooPaths(join(dir, '.cowoo'))
    const database = new CowooDatabase(paths.dbFile)
    const repository = new ProjectRepository(database.db, paths)
    const settingsStore = new ExternalSessionSettingsStore(paths)
    const proj = repository.createProject({
      name: 'Demo',
      repoPaths: [repoA],
      defaultWorkspaceMode: 'local'
    })
    const agent = repository.listProjectAgents(proj.id)[0]!
    const activeThread = repository.createThread({ projectId: proj.id, title: 'Active' })
    const archivedThread = repository.createThread({
      projectId: proj.id,
      title: 'Archived Knowledge'
    })
    const deletedThread = repository.createThread({
      projectId: proj.id,
      title: 'Deleted Knowledge'
    })
    insertMessageRow(
      database.db,
      createUserMessage(archivedThread.id, agent.id, 'Important decision: use WAL mode', 2000)
    )
    insertMessageRow(
      database.db,
      createUserMessage(deletedThread.id, agent.id, 'Temporary draft', 2100)
    )

    const archivedOutcome = repository.archiveTaskThread(archivedThread.id, 3000)
    expect('thread' in archivedOutcome).toBe(true)
    expect(repository.deleteTaskThread(deletedThread.id)).toBe(true)

    const indexService = new SessionIndexService({
      db: database.db,
      paths,
      repository,
      settingsStore,
      externalProviders: []
    })
    const contextService = new SessionContextService(database.db, indexService, settingsStore)

    const transcript = await indexService.readTranscript('cowoo', archivedThread.id)
    expect(transcript?.summary.archived).toBe(true)
    expect(transcript?.turns[0]?.content).toContain('WAL mode')

    const emptyMentions = await indexService.searchSessionMentions(proj.id, {
      query: '',
      threadId: activeThread.id
    })
    expect(emptyMentions.items.some((i) => i.sessionId === archivedThread.id)).toBe(false)
    expect(emptyMentions.hiddenArchivedCount).toBe(1)

    const searchMentions = await indexService.searchSessionMentions(proj.id, {
      query: 'Archived Knowledge',
      threadId: activeThread.id
    })
    expect(searchMentions.items).toHaveLength(1)
    expect(searchMentions.items[0]?.sessionId).toBe(archivedThread.id)
    expect(searchMentions.items[0]?.archived).toBe(true)

    const archivedToken = mentionToken({
      kind: 'session',
      path: `cowoo:${archivedThread.id}`,
      name: 'Archived Knowledge'
    })
    const refs = await contextService.validateAndRecordThreadReferences(
      activeThread.id,
      `Follow ${archivedToken}`
    )
    expect(refs).toHaveLength(1)

    const injected = await contextService.buildPromptContextForMessage(
      activeThread.id,
      `Follow ${archivedToken}`
    )
    expect(injected).toContain('WAL mode')

    // Once referenced in activeThread, empty query now keeps it visible.
    const afterRefMentions = await indexService.searchSessionMentions(proj.id, {
      query: '',
      threadId: activeThread.id
    })
    expect(afterRefMentions.items[0]?.sessionId).toBe(archivedThread.id)
    expect(afterRefMentions.hiddenArchivedCount).toBe(0)

    // Deleted Cowoo thread fails validation with unavailable error (mapped to 422 in route).
    const deletedToken = mentionToken({
      kind: 'session',
      path: `cowoo:${deletedThread.id}`,
      name: 'Deleted Knowledge'
    })
    await expect(
      contextService.validateAndRecordThreadReferences(activeThread.id, `Check ${deletedToken}`)
    ).rejects.toThrow(/no longer available on disk/i)

    database.close()
  })
})
