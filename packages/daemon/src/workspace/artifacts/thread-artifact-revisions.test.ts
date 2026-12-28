import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { type DaemonWsEvent } from '@cowoo/shared'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { ThreadArtifactService } from './thread-artifact-service.js'
import {
  MAX_REVISIONS_PER_ARTIFACT,
  ThreadArtifactRevisionStore
} from './thread-artifact-revisions.js'

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
])

describe('ThreadArtifactService revisions & exportImage', () => {
  it('seeds Git HEAD baseline before first modification and supports non-destructive restore', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-artifact-revs-'))
    const paths = resolveCowooPaths(join(root, 'data'))
    const db = new CowooDatabase(paths.dbFile)
    const events: DaemonWsEvent[] = []
    const service = new ThreadArtifactService(db.db, paths, (event) => events.push(event))
    onTestFinished(async () => {
      await service.closeAll()
      db.close()
      await rm(root, { recursive: true, force: true })
    })

    const repo = join(root, 'repo')
    await mkdir(repo)
    const git = (...args: string[]) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.invalid',
          '-c',
          'commit.gpgsign=false',
          ...args
        ],
        { cwd: repo, stdio: 'pipe' }
      )
    git('init', '-q')
    await writeFile(join(repo, 'copy.md'), 'Version 1 baseline')
    git('add', '.')
    git('commit', '-qm', 'Initial')

    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'Studio',
      repoPaths: [repo],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id })

    const turn = await service.onTurnStart(project, thread, 'writer', 'turn-1')
    await writeFile(join(repo, 'copy.md'), 'Version 2 from agent')
    await service.onTurnFinish(turn, [])

    const res = await service.get(project, thread, true)
    const artifact = res.artifacts.find((item) => item.fileName === 'copy.md')!
    expect(artifact.revisionCount).toBe(2)

    const revList = await service.listRevisions(project, thread, artifact.id)
    expect(revList?.revisions.map((r) => r.revNum)).toEqual([2, 1])
    const rev1 = revList!.revisions.find((r) => r.revNum === 1)!
    const rev1Blob = await service.readRevisionContent(project, thread, artifact.id, rev1.id)
    expect(rev1Blob?.bytes.toString('utf8')).toBe('Version 1 baseline')

    events.length = 0
    const restored = await service.restoreRevision(project, thread, artifact.id, rev1.id)
    expect(restored).toEqual({
      ok: true,
      data: { ok: true, artifactId: artifact.id, restoredToRevNum: 1, newRevNum: 3 }
    })
    expect(await readFile(join(repo, 'copy.md'), 'utf8')).toBe('Version 1 baseline')
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'workspace_file_updated',
        path: 'repo/copy.md',
        deleted: false
      })
    )

    // Archived thread rejects restore with 409
    const archived = { ...thread, status: 'archived' as const, archivedAt: Date.now() }
    const archivedRestore = await service.restoreRevision(project, archived, artifact.id, rev1.id)
    expect(archivedRestore).toMatchObject({ ok: false, status: 409 })
  })

  it('seeds human baseline on first human save and refuses symlink overwrite on restore', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-human-revs-'))
    const paths = resolveCowooPaths(join(root, 'data'))
    const db = new CowooDatabase(paths.dbFile)
    const service = new ThreadArtifactService(db.db, paths, () => {})
    onTestFinished(async () => {
      await service.closeAll()
      db.close()
      await rm(root, { recursive: true, force: true })
    })

    const folder = join(root, 'docs')
    await mkdir(folder)
    const csvPath = join(folder, 'metrics.csv')
    await writeFile(csvPath, 'col,val\na,1\n')
    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'HumanSave',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id })
    await service.captureBaselineAsync(project, thread)

    await writeFile(csvPath, 'col,val\na,2\n')
    await service.humanSave(project, thread, csvPath, 'col,val\na,1\n')

    const res = await service.get(project, thread, true)
    const artifact = res.artifacts.find((item) => item.fileName === 'metrics.csv')!
    const revList = await service.listRevisions(project, thread, artifact.id)
    expect(revList?.revisions.map((r) => r.revNum)).toEqual([2, 1])

    // Replace target with symlink and ensure restore refuses to overwrite it
    await rm(csvPath)
    await symlink(join(root, 'outside.txt'), csvPath)
    const rev1 = revList!.revisions.find((r) => r.revNum === 1)!
    const blocked = await service.restoreRevision(project, thread, artifact.id, rev1.id)
    expect(blocked).toMatchObject({ ok: false, status: 400 })
  })

  it('enforces 20-revision FIFO cap per artifact and exports deduplicated PNGs safely', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-export-png-'))
    const paths = resolveCowooPaths(join(root, 'data'))
    const db = new CowooDatabase(paths.dbFile)
    const service = new ThreadArtifactService(db.db, paths, () => {})
    onTestFinished(async () => {
      await service.closeAll()
      db.close()
      await rm(root, { recursive: true, force: true })
    })

    const folder = join(root, 'media')
    await mkdir(folder)
    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'Media',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id })

    // Invalid magic rejected
    const badMagic = await service.exportImage(
      project,
      thread,
      Buffer.from('not-a-png'),
      'frame.png'
    )
    expect(badMagic).toMatchObject({ ok: false, status: 400 })

    // Traversal rejected
    const badName = await service.exportImage(project, thread, VALID_PNG, '../escape.png')
    expect(badName).toMatchObject({ ok: false, status: 400 })

    // Valid PNG exported and deduplicated
    const first = await service.exportImage(project, thread, VALID_PNG, 'frame-00-12.png')
    expect(first).toMatchObject({ ok: true, data: { fileName: 'frame-00-12.png' } })
    const second = await service.exportImage(project, thread, VALID_PNG, 'frame-00-12.png')
    expect(second).toMatchObject({ ok: true, data: { fileName: 'frame-00-12-2.png' } })

    // Verify 20-revision FIFO pruning directly on ThreadArtifactRevisionStore
    const revStore = new ThreadArtifactRevisionStore(db.db, paths)
    const artifactId = first.ok ? first.data.artifactId : ''
    for (let i = 0; i < MAX_REVISIONS_PER_ARTIFACT + 5; i += 1) {
      await revStore.recordRevisionFromBytes({
        threadId: thread.id,
        artifactId,
        bytes: Buffer.from(`rev-${i}`),
        mimeType: 'text/plain',
        authorKind: 'agent',
        agentId: 'a',
        turnId: `t-${i}`
      })
    }
    const revs = revStore.listRevisions(thread.id, artifactId)
    expect(revs).toHaveLength(MAX_REVISIONS_PER_ARTIFACT)
    expect(revs[0]!.revNum).toBeGreaterThan(MAX_REVISIONS_PER_ARTIFACT)
  })
})
