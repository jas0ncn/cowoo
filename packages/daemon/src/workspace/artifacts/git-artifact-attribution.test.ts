import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { provisionThreadWorktrees } from '../thread-worktree-manager.js'
import { ThreadArtifactService } from './thread-artifact-service.js'

function git(cwd: string, ...args: string[]) {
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
    { cwd, stdio: 'pipe' }
  )
}

async function setup(mode: 'local' | 'worktree' = 'local', names = ['repo']) {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-artifact-git-'))
  const paths = resolveCowooPaths(join(root, 'data'))
  const db = new CowooDatabase(paths.dbFile)
  const service = new ThreadArtifactService(db.db, paths, () => {})
  onTestFinished(async () => {
    await service.closeAll()
    db.close()
    await rm(root, { recursive: true, force: true })
  })
  const container = join(root, 'repos')
  await mkdir(container)
  const repoPaths = names.map((name) => join(container, name))
  for (const repo of repoPaths) {
    await mkdir(repo)
    git(repo, 'init', '-qb', 'topic')
    await writeFile(join(repo, 'report.md'), 'Original')
    await writeFile(join(repo, 'other.md'), 'Original')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'Initial')
  }
  const repository = new ProjectRepository(db.db, paths)
  const project = repository.createProject({
    name: 'Test',
    repoPaths: names.length > 1 ? [container] : repoPaths,
    defaultWorkspaceMode: mode
  })
  const thread = repository.createThread({ projectId: project.id })
  const start = (id: string) => service.onTurnStart(project, thread, 'agent', id)
  const artifacts = async () =>
    (await service.get(project, thread, true)).turns.flatMap((turn) => turn.artifacts)
  return {
    repo: repoPaths[0]!,
    container,
    paths,
    repository,
    service,
    start,
    artifacts,
    project,
    thread
  }
}

it('keeps a clean rebased artifact off the new message even after a tool read and an intermediate refresh', async () => {
  const { repo, service, start, artifacts } = await setup()
  const author = await start('author')
  await writeFile(join(repo, 'report.md'), 'Authored')
  await service.onTurnFinish(author, [])
  git(repo, 'commit', '-qam', 'Create report')
  git(repo, 'checkout', '-qb', 'upstream')
  await writeFile(join(repo, 'report.md'), 'Changed upstream')
  await writeFile(join(repo, 'README.md'), 'Imported')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'Update documents')
  git(repo, 'checkout', '-q', 'topic')
  git(repo, 'commit', '--allow-empty', '-qm', 'Local commit')

  const sync = await start('sync')
  service.recordToolPathHint(sync, { path: 'repo/report.md' })
  git(repo, 'checkout', 'upstream', '--', 'README.md')
  expect((await artifacts()).map((file) => file.fileName)).toEqual(['report.md'])
  git(repo, 'restore', '--source=HEAD', '--staged', '--worktree', 'README.md')
  git(repo, 'rebase', 'upstream')
  await service.onTurnFinish(sync, [])

  const result = await artifacts()
  expect(result).toMatchObject([
    { fileName: 'report.md', createdTurnId: 'author', latestTurnId: null }
  ])
  expect(result[0]!.lineage.some((e) => e.turnId === 'sync')).toBe(false)
})

it('scopes HEAD changes per repository and keeps new script outputs when a branch changes', async () => {
  const { container, repo, start, service, artifacts } = await setup('local', ['repo', 'second'])
  git(repo, 'checkout', '-qb', 'upstream')
  await writeFile(join(repo, 'report.md'), 'Incoming')
  git(repo, 'commit', '-qam', 'Update report')
  git(repo, 'checkout', '-q', 'topic')
  const turn = await start('sync')
  git(repo, 'merge', '--ff-only', 'upstream')
  await writeFile(join(repo, 'report.md'), 'Unexplained tracked edit')
  await writeFile(join(repo, 'new output.csv'), 'Output')
  await writeFile(join(container, 'second', 'report.md'), 'Normal edit')
  await service.onTurnFinish(turn, [])
  const result = await artifacts()
  expect(result.find((item) => item.logicalPath === 'repos/repo/report.md')?.updatedByKind).toBe(
    'local'
  )
  expect(
    result
      .filter((item) => item.latestTurnId === 'sync')
      .map((item) => item.logicalPath)
      .toSorted()
  ).toEqual(['repos/repo/new output.csv', 'repos/second/report.md'])
})

it('requires evidence for metadata and accepts an explicitly edited staged path after checkout', async () => {
  const { repo, service, start, artifacts } = await setup()
  git(repo, 'branch', 'old')
  git(repo, 'commit', '--allow-empty', '-qm', 'Advance')
  const turn = await start('checkout')
  git(repo, 'checkout', '-q', 'old')
  await mkdir(join(repo, 'i18n'))
  await writeFile(join(repo, 'i18n', 'en.json'), '{}')
  await writeFile(join(repo, 'package.json'), '{}')
  await writeFile(join(repo, 'report.md'), 'Explicit edit')
  git(repo, 'add', 'report.md')
  service.recordToolPathHint(turn, { changes: [{ file_path: './repo/report.md' }] })
  await service.onTurnFinish(turn, [])
  const result = await artifacts()
  expect(
    result.filter((item) => item.latestTurnId === 'checkout').map((item) => item.logicalPath)
  ).toEqual(['repo/report.md'])
  const edit = await start('manifest')
  service.recordToolPathHint(edit, { path: 'repo/package.json' })
  await writeFile(join(repo, 'package.json'), '{"name":"example"}')
  await service.onTurnFinish(edit, [])
  expect(await artifacts()).toContainEqual(
    expect.objectContaining({
      fileName: 'package.json',
      latestTurnId: 'manifest'
    })
  )
})

it('never walks a newly provisioned worktree as a loose directory and sees its actual outputs', async () => {
  const { paths, service, repository, project, thread, start } = await setup('worktree')
  const turn = await start('mount')
  const mounts = await provisionThreadWorktrees(paths, project, thread, {
    repos: ['repo'],
    branchName: 'task'
  })
  expect((await service.get(project, thread, true)).totalDeliverables).toBe(0)
  const mounted = repository.updateThreadWorktrees(thread.id, 'worktree', mounts)!
  await writeFile(join(mounts[0]!.path, 'result.csv'), 'Generated')
  await service.onTurnFinish(turn, [])
  const result = await service.get(project, mounted, true)
  expect(result.turns.flatMap((group) => group.artifacts)).toMatchObject([
    { logicalPath: 'repo/result.csv', latestTurnId: 'mount' }
  ])
})

it('keeps ownership on a timestamp-only checkout and parses staged renames with spaces', async () => {
  const { repo, service, start, artifacts } = await setup()
  const turn = await start('rename')
  git(repo, 'mv', 'other.md', 'renamed report.md')
  await writeFile(join(repo, 'result.json'), '{}')
  git(repo, 'add', 'result.json')
  await service.onTurnFinish(turn, [])
  git(repo, 'commit', '-qm', 'Save outputs')
  const sync = await start('refresh')
  await utimes(join(repo, 'renamed report.md'), 1, 1)
  await service.onTurnFinish(sync, [])
  const result = await artifacts()
  expect(result).toHaveLength(2)
  expect(result).toContainEqual(
    expect.objectContaining({
      fileName: 'renamed report.md',
      status: 'modified',
      latestTurnId: 'rename'
    })
  )
  expect(result).toContainEqual(
    expect.objectContaining({
      fileName: 'result.json',
      status: 'added',
      latestTurnId: 'rename'
    })
  )
})

it('preserves real deletions while excluding unrelated tracked edits from a hinted turn', async () => {
  const { repo, service, start, artifacts } = await setup()
  const author = await start('author')
  await writeFile(join(repo, 'report.md'), 'Draft')
  await service.onTurnFinish(author, [])
  git(repo, 'commit', '-qam', 'Draft report')
  const remove = await start('remove')
  service.recordToolPathHint(remove, { path: 'repo/report.md' })
  git(repo, 'rm', 'report.md')
  await writeFile(join(repo, 'other.md'), 'Unrelated edit')
  await service.onTurnFinish(remove, [])
  expect(await artifacts()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ fileName: 'report.md', status: 'deleted', latestTurnId: 'remove' }),
      expect.objectContaining({ fileName: 'other.md', updatedByKind: 'local' })
    ])
  )
})
