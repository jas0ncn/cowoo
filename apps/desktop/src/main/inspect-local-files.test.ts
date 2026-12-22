import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_FOLDER_ENTRY_COUNT } from '@cowoo/shared'
import { inspectLocalFiles } from './inspect-local-files.js'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await chmod(dir, 0o755).catch(() => undefined)
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('inspectLocalFiles', () => {
  it('inspects regular, empty, noise-only, and trailing-slash directories', async () => {
    const root = await makeTempDir('cowoo-inspect-')
    const regular = join(root, 'logs')
    const empty = join(root, 'empty')
    const noiseOnly = join(root, 'noise-only')
    await mkdir(regular)
    await mkdir(empty)
    await mkdir(noiseOnly)
    await writeFile(join(regular, 'a.log'), 'hello')
    await writeFile(join(regular, '.DS_Store'), 'noise')
    await mkdir(join(regular, 'sub'))
    await writeFile(join(noiseOnly, '.DS_Store'), 'noise')
    await writeFile(join(noiseOnly, 'Thumbs.db'), 'noise')

    const results = await inspectLocalFiles([`${regular}/`, empty, noiseOnly])
    expect(results).toHaveLength(3)
    expect(results[0]).toMatchObject({
      path: `${regular}/`,
      normalizedPath: regular,
      kind: 'directory',
      name: 'logs',
      entryCount: 2,
      entryCountTruncated: false,
      isSymlink: false
    })
    expect(results[1]).toMatchObject({
      path: empty,
      normalizedPath: empty,
      kind: 'directory',
      name: 'empty',
      entryCount: 0,
      entryCountTruncated: false
    })
    expect(results[2]).toMatchObject({
      path: noiseOnly,
      kind: 'directory',
      entryCount: 0,
      entryCountTruncated: false
    })
  })

  it('short-circuits directory counting past MAX_FOLDER_ENTRY_COUNT', async () => {
    const root = await makeTempDir('cowoo-inspect-big-')
    const bigDir = join(root, 'many')
    await mkdir(bigDir)
    const writes: Promise<void>[] = []
    for (let i = 0; i < MAX_FOLDER_ENTRY_COUNT + 25; i += 1) {
      writes.push(writeFile(join(bigDir, `f-${i}`), ''))
    }
    await Promise.all(writes)

    const [result] = await inspectLocalFiles([bigDir])
    expect(result).toMatchObject({
      kind: 'directory',
      entryCount: MAX_FOLDER_ENTRY_COUNT,
      entryCountTruncated: true
    })
  })

  it('resolves valid directory symlinks and flags broken symlinks as not_found', async () => {
    const root = await makeTempDir('cowoo-inspect-link-')
    const target = join(root, 'target')
    const link = join(root, 'link-dir')
    const broken = join(root, 'broken-link')
    await mkdir(target)
    await writeFile(join(target, 'item.txt'), 'ok')
    await symlink(target, link)
    await symlink(join(root, 'does-not-exist'), broken)

    const [validRes, brokenRes] = await inspectLocalFiles([link, broken])
    expect(validRes).toMatchObject({
      kind: 'directory',
      name: 'link-dir',
      isSymlink: true,
      entryCount: 1
    })
    if (validRes?.kind === 'directory') {
      expect(validRes.resolvedPath).toBeTruthy()
      expect(validRes.resolvedPath).not.toBe(validRes.normalizedPath)
    }
    expect(brokenRes).toEqual({ path: broken, kind: 'unreadable', reason: 'not_found' })
  })

  it('reports permission errors on unreadable directories and preserves root path naming', async () => {
    const root = await makeTempDir('cowoo-inspect-perm-')
    const locked = join(root, 'locked')
    await mkdir(locked)
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      await chmod(locked, 0o000)
      tempDirs.push(locked)
      const [lockedRes] = await inspectLocalFiles([locked])
      expect(lockedRes).toEqual({ path: locked, kind: 'unreadable', reason: 'permission' })
      await chmod(locked, 0o755)
    }

    if (process.platform !== 'win32') {
      const [rootRes] = await inspectLocalFiles(['/'])
      expect(rootRes?.kind).toBe('directory')
      if (rootRes?.kind === 'directory') {
        expect(rootRes.name).toBe('/')
        expect(rootRes.normalizedPath).toBe('/')
        expect(rootRes.parentDir).toBe('')
      }
    }
  })
})
