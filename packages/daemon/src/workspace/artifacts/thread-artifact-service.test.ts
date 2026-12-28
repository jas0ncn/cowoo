import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { access, mkdir, mkdtemp, realpath, rm, unlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { MessageSchema, ThreadArtifactsResponseSchema, type DaemonWsEvent } from '@cowoo/shared'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { ThreadArtifactService } from './thread-artifact-service.js'
import { ThreadArtifactStore } from './thread-artifact-store.js'

const { change } = vi.hoisted(() => ({
  change: new Map<string, (kind: string, name: string) => void>()
}))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  watch: (path: string, options: object, listener: (kind: string, name: string) => void) => {
    change.set(path, listener)
    return Object.assign(new EventEmitter(), { close: () => change.delete(path) })
  }
}))

function publication(id: string, threadId: string, senderAgentId: string, content: string) {
  return MessageSchema.parse({
    id,
    threadId,
    senderAgentId,
    senderType: 'agent',
    content,
    steps: [],
    status: 'done',
    createdAt: Date.now(),
    completedAt: Date.now(),
    targetAgentId: null,
    usage: null
  })
}

it('preserves the baseline, tracks code + deliverables with latest-owner turns, and restores dismissed paths on recreation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-thread-artifacts-'))
  const paths = resolveCowooPaths(join(root, 'data'))
  const db = new CowooDatabase(paths.dbFile)
  const events: DaemonWsEvent[] = []
  const service = new ThreadArtifactService(db.db, paths, (event) => events.push(event))
  try {
    const folder = join(root, 'documents')
    await mkdir(folder)
    const baseline = join(folder, 'existing.md')
    await writeFile(baseline, 'Existing file')
    await utimes(baseline, 1, 1)
    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'Artifacts',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id })
    expect(db.db.prepare('SELECT version FROM schema_migrations WHERE version = 45').get()).toEqual(
      { version: 45 }
    )
    expect(db.db.prepare('SELECT version FROM schema_migrations WHERE version = 51').get()).toEqual(
      { version: 51 }
    )
    await service.captureBaselineAsync(project, thread)
    expect(await service.get(project, thread)).toMatchObject({
      baselineReady: true,
      baselineFileCount: 1,
      totalCount: 0,
      deliverableCount: 0,
      totalDeliverables: 0,
      hasGitRepos: false
    })

    const touchedAt = Date.now() / 1000
    await utimes(baseline, touchedAt, touchedAt)
    expect(await service.get(project, thread, true)).toMatchObject({
      totalCount: 0,
      totalDeliverables: 0
    })

    const first = await service.onTurnStart(project, thread, 'agent-a', 'turn-a')
    const second = await service.onTurnStart(project, thread, 'agent-b', 'turn-b')
    service.recordToolPathHint(first, { file_path: 'documents/report.md' })
    await Promise.all([
      writeFile(join(folder, 'report.md'), 'First report'),
      writeFile(join(folder, 'build.log'), 'Noise'),
      writeFile(join(folder, 'script.py'), 'print(1)')
    ])
    await service.onTurnFinish(first, [
      publication('public-a', thread.id, 'agent-a', 'Published report.md')
    ])
    const created = ThreadArtifactsResponseSchema.parse(await service.get(project, thread))
    const reportArtifact = created.artifacts.find(({ fileName }) => fileName === 'report.md')
    const scriptArtifact = created.artifacts.find(({ fileName }) => fileName === 'script.py')
    const artifactId = reportArtifact?.id
    expect(created).toMatchObject({
      totalCount: 2,
      deliverableCount: 1,
      codeCount: 1,
      totalDeliverables: 1,
      hiddenNonDeliverableCount: 0
    })
    expect(scriptArtifact).toMatchObject({ category: 'code', isDeliverable: false })
    expect(reportArtifact).toMatchObject({
      createdByAgentId: 'agent-a',
      latestMessageId: 'public-a',
      status: 'added',
      isDeliverable: true
    })
    await writeFile(join(folder, 'report.md'), 'Updated report from agent B')
    await service.onTurnFinish(second, [
      publication('public-b', thread.id, 'agent-b', 'Updated report.md')
    ])
    const updated = await service.get(project, thread)
    // Full lineage timeline: both turn-a (added) and turn-b (modified) are preserved
    expect(updated.turns.find(({ turnKey }) => turnKey === 'turn-a')?.artifacts[0]).toMatchObject({
      id: artifactId,
      updatedByAgentId: 'agent-a',
      latestMessageId: 'public-a',
      status: 'added'
    })
    expect(updated.turns.find(({ turnKey }) => turnKey === 'turn-b')?.artifacts[0]).toMatchObject({
      id: artifactId,
      updatedByAgentId: 'agent-b',
      latestMessageId: 'public-b',
      status: 'modified',
      revisionCount: 2
    })

    events.length = 0
    await writeFile(baseline, 'Edited in a local editor')
    const notify = change.get(await realpath(folder))
    expect(notify).toBeTypeOf('function')
    notify?.('change', 'existing.md')
    await vi.waitFor(
      () =>
        expect(events).toContainEqual(
          expect.objectContaining({
            kind: 'thread_artifacts_updated',
            totalCount: 3,
            deliverableCount: 2,
            totalDeliverables: 2
          })
        ),
      { timeout: 1000, interval: 25 }
    )
    expect((await service.get(project, thread)).artifacts).toContainEqual(
      expect.objectContaining({
        fileName: 'existing.md',
        updatedByKind: 'local',
        status: 'modified'
      })
    )
    await unlink(join(folder, 'report.md'))
    const removed = await service.get(project, thread, true)
    expect(removed.totalCount).toBe(2)
    expect(removed.deliverableCount).toBe(1)
    expect(removed.deletedCount).toBe(1)
    expect(removed.categoryCounts.doc).toBe(1)
    expect(removed.artifacts).toContainEqual(
      expect.objectContaining({ id: artifactId, status: 'deleted' })
    )
    expect(await service.dismiss(project, thread, artifactId!)).toBe(true)
    expect((await service.get(project, thread)).artifacts).toHaveLength(2)
    await writeFile(join(folder, 'report.md'), 'Restored file')
    const restored = await service.get(project, thread, true)
    expect(restored.artifacts).toContainEqual(
      expect.objectContaining({ id: artifactId, status: 'added' })
    )
    await expect(access(join(folder, '.git'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(repository.deleteTaskThread(thread.id)).toBe(true)
    for (const table of [
      'thread_artifact_baselines',
      'thread_artifact_baseline_entries',
      'thread_artifacts',
      'thread_artifact_events',
      'thread_artifact_revisions'
    ]) {
      expect(db.db.prepare(`SELECT count(*) AS count FROM ${table}`).get()).toEqual({ count: 0 })
    }
  } finally {
    await service.closeAll()
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('collects all changed files (code + deliverables) from a Git mount and tracks outer workspace files separately', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-hybrid-artifacts-'))
  const paths = resolveCowooPaths(join(root, 'data'))
  const db = new CowooDatabase(paths.dbFile)
  const service = new ThreadArtifactService(db.db, paths, () => {})
  try {
    const folder = join(root, 'repository')
    await mkdir(folder)
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', folder, ...args], { stdio: 'ignore' })
    git('init', '-q')
    await writeFile(join(folder, 'tracked.md'), 'Committed')
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial')
    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'Hybrid',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id })
    const turn = await service.onTurnStart(project, thread, 'agent', 'turn')
    await Promise.all([
      writeFile(join(folder, 'tracked.md'), 'Modified'),
      writeFile(join(folder, 'new.csv'), 'value\n1\n'),
      writeFile(join(folder, 'code.ts'), 'export const value = 1'),
      writeFile(
        join(paths.projectsDir, project.id, 'workspace-0', 'proposal.md'),
        '# Outer workspace'
      )
    ])
    await service.onTurnFinish(turn, [])
    const response = await service.get(project, thread)
    expect(response).toMatchObject({
      hasGitRepos: true,
      totalCount: 4,
      deliverableCount: 3,
      codeCount: 1,
      totalDeliverables: 3,
      hiddenNonDeliverableCount: 0
    })
    expect(response.artifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          logicalPath: 'repository/tracked.md',
          status: 'modified',
          isDeliverable: true
        }),
        expect.objectContaining({
          logicalPath: 'repository/new.csv',
          status: 'added',
          isDeliverable: true
        }),
        expect.objectContaining({
          logicalPath: 'repository/code.ts',
          status: 'added',
          category: 'code',
          isDeliverable: false
        }),
        expect.objectContaining({
          logicalPath: '__cowoo_workspace__/proposal.md',
          status: 'added',
          isDeliverable: true
        })
      ])
    )
  } finally {
    await service.closeAll()
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps direct-chat ownership separate when a task shares the same files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-direct-artifacts-'))
  const paths = resolveCowooPaths(join(root, 'data'))
  const db = new CowooDatabase(paths.dbFile)
  const events: DaemonWsEvent[] = []
  const service = new ThreadArtifactService(db.db, paths, (event) => events.push(event))
  try {
    const folder = join(root, 'shared')
    await mkdir(folder)
    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'Shared workspace',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const agent = repository.listProjectAgents(project.id)[0]!
    const direct = repository.getOrCreateDirectThread(project.id, agent.id)!
    const task = repository.createThread({ projectId: project.id })
    await service.captureBaselineAsync(project, task)
    const taskFile = join(folder, 'task-report.md')
    const taskTurn = await service.onTurnStart(project, task, agent.id, 'task-turn')
    await writeFile(taskFile, 'Task output')
    await service.onTurnFinish(taskTurn, [])

    const legacy = new ThreadArtifactStore(db.db)
    legacy.recordChanges(direct, [
      {
        path: 'shared/task-report.md',
        file: { mtimeMs: 1, sizeBytes: 11 },
        status: 'added',
        actor: { kind: 'local', agentId: null, turnId: null }
      }
    ])
    expect(await service.get(project, task, true)).toMatchObject({ totalDeliverables: 1 })
    expect(await service.get(project, direct, true)).toMatchObject({
      totalCount: 0,
      totalDeliverables: 0,
      hiddenNonDeliverableCount: 0,
      turns: []
    })

    const first = await service.onTurnStart(project, direct, agent.id, 'direct-turn')
    await writeFile(join(folder, 'direct-report.md'), 'Direct output from an unhinted script')
    await service.onTurnFinish(first, [
      publication('direct-publication', direct.id, agent.id, 'Created direct-report.md')
    ])
    expect(await service.get(project, direct, true)).toMatchObject({
      totalCount: 1,
      totalDeliverables: 1,
      turns: [
        { artifacts: [{ fileName: 'direct-report.md', latestMessageId: 'direct-publication' }] }
      ]
    })

    const next = await service.onTurnStart(project, direct, agent.id, 'next-direct-turn')
    const concurrent = await service.onTurnStart(project, task, agent.id, 'concurrent-task-turn')
    await writeFile(join(folder, 'sibling-output.md'), 'Created while both turns are active')
    await service.onTurnFinish(concurrent, [])
    service.recordToolPathHint(next, {
      file_path: join(paths.projectsDir, project.id, 'workspace-0', 'shared', 'direct-chart.svg')
    })
    await writeFile(join(folder, 'direct-chart.svg'), '<svg />')
    await service.onTurnFinish(next, [])
    await writeFile(join(folder, 'external-output.csv'), 'value\n1\n')
    const result = await service.get(project, direct, true)
    expect(result.totalDeliverables).toBe(2)
    expect(result.artifacts.map(({ fileName }) => fileName).toSorted()).toEqual([
      'direct-chart.svg',
      'direct-report.md'
    ])
    expect(
      events.filter(
        (event) => event.kind === 'thread_artifacts_updated' && event.threadId === direct.id
      )
    ).not.toContainEqual(expect.objectContaining({ totalDeliverables: 3 }))
  } finally {
    await service.closeAll()
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})

it('preserves added status when a newly created file is rewritten within the same turn', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-same-turn-added-'))
  const paths = resolveCowooPaths(join(root, 'data'))
  const db = new CowooDatabase(paths.dbFile)
  const service = new ThreadArtifactService(db.db, paths, () => {})
  try {
    const folder = join(root, 'media')
    await mkdir(folder)
    const repository = new ProjectRepository(db.db, paths)
    const project = repository.createProject({
      name: 'SameTurnAdded',
      repoPaths: [folder],
      defaultWorkspaceMode: 'local'
    })
    const thread = repository.createThread({ projectId: project.id })
    await service.captureBaselineAsync(project, thread)

    const turn1 = await service.onTurnStart(project, thread, 'agent-a', 'turn-1')
    const clip = join(folder, 'clip.mp4')
    await writeFile(clip, 'initial-pass')
    // Mid-turn scan captures initial creation as added
    await service.get(project, thread, true)
    // Same-turn rewrite (e.g. ffmpeg +faststart) should keep added status
    await writeFile(clip, 'faststart-rewritten-pass')
    await service.onTurnFinish(turn1, [
      publication('pub-1', thread.id, 'agent-a', 'Created clip.mp4')
    ])

    const afterTurn1 = await service.get(project, thread)
    const artifact = afterTurn1.artifacts.find((item) => item.fileName === 'clip.mp4')!
    expect(artifact.status).toBe('added')
    expect(artifact.lineage).toHaveLength(1)
    expect(artifact.lineage[0]).toMatchObject({
      turnId: 'turn-1',
      agentId: 'agent-a',
      action: 'added'
    })

    // Next turn modification transitions current status to modified while preserving turn-1 as added
    const turn2 = await service.onTurnStart(project, thread, 'agent-b', 'turn-2')
    await writeFile(clip, 'turn-2-reencoded')
    await service.onTurnFinish(turn2, [
      publication('pub-2', thread.id, 'agent-b', 'Reencoded clip.mp4')
    ])
    const afterTurn2 = await service.get(project, thread)
    const updated = afterTurn2.artifacts.find((item) => item.fileName === 'clip.mp4')!
    expect(updated.status).toBe('modified')
    expect(updated.lineage.map((e) => [e.turnId, e.agentId, e.action])).toEqual([
      ['turn-1', 'agent-a', 'added'],
      ['turn-2', 'agent-b', 'modified']
    ])

    // Same-turn delete after add transitions to deleted
    const turn3 = await service.onTurnStart(project, thread, 'agent-c', 'turn-3')
    const tempNote = join(folder, 'temp.md')
    await writeFile(tempNote, 'ephemeral')
    await service.get(project, thread, true)
    await unlink(tempNote)
    await service.onTurnFinish(turn3, [])
    const afterTurn3 = await service.get(project, thread)
    const deletedTemp = afterTurn3.artifacts.find((item) => item.fileName === 'temp.md')!
    expect(deletedTemp.status).toBe('deleted')
    expect(deletedTemp.lineage[0]?.action).toBe('deleted')
  } finally {
    await service.closeAll()
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
