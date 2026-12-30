import { it, expect } from 'vitest'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  resolveProjectFolderByPath as pathMatch,
  resolveProjectFolderByFingerprint as match,
  resolveProjectFoldersByFingerprints as scan
} from './folder-fingerprint-matcher.js'
const fp = (name: string) => ({ name, childNames: ['.DS_Store'] })
it('checks canonical containment and ranks visible sets before partial matches', async ({
  onTestFinished
}) => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), 'folder-test-')))
  onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const root = join(temp, 'project')
  for (const path of ['a/utils', 'b/utils', 'a/repo/.git', 'b/repo/extra', 'unique'])
    await mkdir(join(root, path), { recursive: true })
  await writeFile(join(root, 'file'), '')
  await symlink(temp, join(root, 'escape'), 'junction')
  expect(await pathMatch(root, root)).toMatchObject({
    folder: { subpath: '', isProjectRoot: true }
  })
  expect(await pathMatch(root, 'a/utils')).toMatchObject({
    folder: { subpath: 'a/utils', isProjectRoot: false }
  })
  for (const p of [temp, 'escape', '../'])
    expect(await pathMatch(root, p)).toMatchObject({ code: 'outside_project' })
  expect(await pathMatch(root, 'file')).toMatchObject({ code: 'not_directory' })
  expect(await pathMatch(root, 'missing')).toMatchObject({ code: 'not_found' })

  expect(await match(root, fp('missing'))).toMatchObject({ code: 'outside_project' })
  expect(await match(root, fp('project'))).toMatchObject({ folder: { isProjectRoot: true } })
  expect(await match(root, fp('repo'))).toMatchObject({ folder: { subpath: 'a/repo' } })
  expect(await match(root, fp('utils'))).toMatchObject({
    status: 'ambiguous',
    candidates: [{ subpath: 'a/utils' }, { subpath: 'b/utils' }]
  })
  const results = await scan(
    [root, join(root, 'a')].map((path) => ({ root: path, maxDepth: 3 })),
    ['unique', 'utils', 'missing', 'repo'].map(fp)
  )
  expect(results.map((r) => r.status)).toEqual(['resolved', 'ambiguous', 'not_found', 'resolved'])
  expect(results[3]?.candidates).toMatchObject([{ isGit: true }])
})
