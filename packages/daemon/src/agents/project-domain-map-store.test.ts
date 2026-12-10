import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ProjectDomainMapStore } from './project-domain-map-store.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('ProjectDomainMapStore', () => {
  it('returns empty content and null updatedAt when DOMAIN_MAP.md does not exist', async () => {
    const root = makeTempDir('cowoo-domain-map-empty-')
    const store = new ProjectDomainMapStore(resolveCowooPaths(root))

    expect(await store.read('proj-1')).toBe('')
    expect(await store.readWithMetadata('proj-1')).toEqual({ content: '', updatedAt: null })
    expect(await store.delete('proj-1')).toBe(false)
  })

  it('writes atomically with 0o600 permissions, reads back metadata, and deletes', async () => {
    const root = makeTempDir('cowoo-domain-map-rw-')
    const paths = resolveCowooPaths(root)
    const store = new ProjectDomainMapStore(paths)

    const content = '# Domain Map\n\n- Checkout: `order-svc/src/checkout/`\n'
    const written = await store.write('proj-1', content)
    expect(written.updatedAt).toBeGreaterThan(0)

    const filePath = store.resolveFilePath('proj-1')
    expect(filePath).toBe(join(paths.projectsDir, 'proj-1', 'DOMAIN_MAP.md'))
    expect(statSync(filePath).mode & 0o777).toBe(0o600)

    expect(await store.read('proj-1')).toBe(content)
    const withMeta = await store.readWithMetadata('proj-1')
    expect(withMeta.content).toBe(content)
    expect(withMeta.updatedAt).toBe(written.updatedAt)

    expect(await store.delete('proj-1')).toBe(true)
    expect(await store.readWithMetadata('proj-1')).toEqual({ content: '', updatedAt: null })
  })

  it('rejects invalid project IDs and path traversal attempts', async () => {
    const root = makeTempDir('cowoo-domain-map-traversal-')
    const store = new ProjectDomainMapStore(resolveCowooPaths(root))

    await expect(store.read('')).rejects.toThrow()
    await expect(store.read('.')).rejects.toThrow()
    await expect(store.read('..')).rejects.toThrow()
    await expect(store.write('../escape', 'bad')).rejects.toThrow()
    await expect(store.write('proj/nested', 'bad')).rejects.toThrow()
    await expect(store.write('proj\\nested', 'bad')).rejects.toThrow()
    await expect(store.write(' proj ', 'bad')).rejects.toThrow()
  })

  it('rejects symlink escapes for project directories and DOMAIN_MAP.md', async () => {
    const root = makeTempDir('cowoo-domain-map-symlink-')
    const outside = makeTempDir('cowoo-domain-map-outside-')
    const paths = resolveCowooPaths(root)
    const store = new ProjectDomainMapStore(paths)

    mkdirSync(paths.projectsDir, { recursive: true })
    symlinkSync(outside, join(paths.projectsDir, 'linked-proj'), 'dir')
    await expect(store.read('linked-proj')).rejects.toThrow(/symlink/i)
    await expect(store.write('linked-proj', 'evil')).rejects.toThrow(/symlink/i)

    const safeProjDir = join(paths.projectsDir, 'safe-proj')
    mkdirSync(safeProjDir, { recursive: true })
    const secretFile = join(outside, 'secret.txt')
    writeFileSync(secretFile, 'secret')
    symlinkSync(secretFile, join(safeProjDir, 'DOMAIN_MAP.md'))
    await expect(store.read('safe-proj')).rejects.toThrow(/symlink/i)
    await expect(store.write('safe-proj', 'overwrite')).rejects.toThrow(/symlink/i)
  })
})
