import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { stageReleaseNotesResource } from './release-notes-resource.mjs'

let root

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cowoo-release-resource-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

it('copies the versioned release-note source into packaged resources', () => {
  const desktopDir = join(root, 'apps', 'desktop')
  const resourcesDir = join(root, 'resources')
  mkdirSync(join(root, 'release-notes'), { recursive: true })
  mkdirSync(resourcesDir, { recursive: true })
  const content = JSON.stringify({ version: '1.2.3', locales: {} })
  writeFileSync(join(root, 'release-notes', 'v1.2.3.json'), content)

  const target = stageReleaseNotesResource({ desktopDir, resourcesDir, version: '1.2.3' })

  expect(target).toBe(join(resourcesDir, 'release-notes.json'))
  expect(readFileSync(target, 'utf8')).toBe(content)
})

it('removes a stale resource and tolerates legacy versions without release notes', () => {
  const desktopDir = join(root, 'apps', 'desktop')
  const resourcesDir = join(root, 'resources')
  mkdirSync(resourcesDir, { recursive: true })
  const target = join(resourcesDir, 'release-notes.json')
  writeFileSync(target, 'stale')

  expect(stageReleaseNotesResource({ desktopDir, resourcesDir, version: '1.2.4' })).toBeNull()
  expect(existsSync(target)).toBe(false)
})
