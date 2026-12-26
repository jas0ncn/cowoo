import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { prepareDaemonPaths } from './migrate-woo-files.js'

it('moves legacy Woo data once without overwriting a newer configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'woo-upgrade-'))
  try {
    await mkdir(join(root, 'chief'))
    await writeFile(join(root, 'chief', 'FOLLOW_UPS.md'), 'owner notes')
    await writeFile(join(root, 'chief-settings.json'), 'saved')
    await prepareDaemonPaths(root)
    await writeFile(join(root, 'chief-settings.json'), 'stale')
    await prepareDaemonPaths(root)
    expect(await readFile(join(root, 'woo-settings.json'), 'utf8')).toBe('saved')
    expect(await readFile(join(root, 'woo', 'FOLLOW_UPS.md'), 'utf8')).toBe('owner notes')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
