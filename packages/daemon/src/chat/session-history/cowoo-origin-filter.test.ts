import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { saveAgentSessionHandle } from '../../coordinator/turns/agent-session-store.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { CowooOriginFilter } from './cowoo-origin-filter.js'

const fixtures: Array<{ dir: string; database?: CowooDatabase }> = []

function createTempCowoo() {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-origin-filter-'))
  const fixture: (typeof fixtures)[number] = { dir }
  fixtures.push(fixture)
  const paths = resolveCowooPaths(join(dir, 'cowoo'))
  const database = new CowooDatabase(paths.dbFile)
  fixture.database = database
  const repository = new ProjectRepository(database.db, paths)
  return { dir, paths, database, repository }
}

afterEach(() => {
  for (const { dir, database } of fixtures.splice(0)) {
    database?.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('CowooOriginFilter (4-layer anti-echo guard)', () => {
  it('excludes sessions whose workspace path falls inside ~/.cowoo (Layer 1)', async () => {
    const { paths, database } = createTempCowoo()
    const filter = new CowooOriginFilter(database.db, paths)

    expect(await filter.isCowooWorkspacePath(join(paths.projectsDir, 'p1', 'workspace'))).toBe(true)
    const workspaceUrl = pathToFileURL(join(paths.threadsDir, 't1', 'workspace with spaces'))
    expect(await filter.isCowooWorkspacePath(workspaceUrl.href)).toBe(true)
    workspaceUrl.hostname = 'remote.invalid'
    expect(await filter.isCowooWorkspacePath(workspaceUrl.href)).toBe(false)
    expect(await filter.isCowooWorkspacePath(`${paths.rootDir}-sibling`)).toBe(false)
  })

  it('excludes sessions carrying the cowoo protocol originator (Layer 2)', async () => {
    const { paths, database } = createTempCowoo()
    const filter = new CowooOriginFilter(database.db, paths)

    expect(filter.isCowooOriginator('cowoo')).toBe(true)
    expect(filter.isCowooOriginator('Cowoo')).toBe(true)
    expect(filter.isCowooOriginator('codex_cli_rs')).toBe(false)
  })

  it('retains owned native session IDs even after the Cowoo thread is deleted (Layer 3)', async () => {
    const { dir, paths, database, repository } = createTempCowoo()
    const repoDir = join(dir, 'repo-a')
    mkdirSync(repoDir, { recursive: true })
    const project = repository.createProject({
      name: 'Demo',
      repoPaths: [repoDir],
      defaultWorkspaceMode: 'local'
    })
    const agent = repository.listProjectAgents(project.id)[0]!
    const thread = repository.createThread({ projectId: project.id, title: 'Temp Task' })

    saveAgentSessionHandle(database.db, thread.id, agent, 'native-codex-999')
    expect(repository.deleteTaskThread(thread.id)).toBe(true)

    const filter = new CowooOriginFilter(database.db, paths)
    expect(filter.isOwnedNativeSessionId('native-codex-999')).toBe(true)
    expect(await filter.isExcludedByMetadata({ nativeSessionId: 'native-codex-999' })).toBe(true)
    expect(filter.isOwnedNativeSessionId('external-codex-123')).toBe(false)
  })

  it('detects Cowoo system-context fingerprints and caches results (Layer 4)', async () => {
    const { paths, database } = createTempCowoo()
    const filter = new CowooOriginFilter(database.db, paths)

    const cowooSample =
      'You are @FE, a teammate in Cowoo project "Shop". Speak in your own name and take responsibility.'
    const normalSample = 'Help me refactor the auth middleware for 401 refresh lock.'

    expect(await filter.hasCowooPromptFingerprint('codex:s1:100', async () => cowooSample)).toBe(
      true
    )
    expect(await filter.hasCowooPromptFingerprint('codex:s2:100', async () => normalSample)).toBe(
      false
    )
    expect(
      await filter.hasCowooPromptFingerprint(
        'codex:s3:100',
        async () => 'You are "FE", a teammate in Cowoo project "Shop".'
      )
    ).toBe(true)
    // Cached result is returned without recomputation for same revision key.
    expect(
      await filter.hasCowooPromptFingerprint('codex:s1:100', async () => {
        throw new Error('Repeated read')
      })
    ).toBe(true)
  })
})
