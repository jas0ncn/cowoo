import { mkdtempSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { inspectGlobalCliInstall, installGlobalCliSymlink } from './cli-path-installer.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('cli-path-installer', () => {
  it('installs and inspects a POSIX symlink idempotently', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-cli-install-home-'))
    const targetDir = mkdtempSync(join(tmpdir(), 'cowoo-cli-install-bin-'))
    tempDirs.push(home, targetDir)
    const paths = resolveCowooPaths(home)

    const before = await inspectGlobalCliInstall(paths, { platform: 'darwin', targetDir })
    expect(before.installed).toBe(false)
    expect(before.conflict).toBe(false)

    const installed = await installGlobalCliSymlink(paths, {
      platform: 'darwin',
      targetDir,
      execPath: process.execPath,
      cliBinPath: '/opt/cowoo/cli/dist/bin.js'
    })
    expect(installed.installed).toBe(true)
    expect(installed.globalLinkPath).toBe(join(targetDir, 'cowoo'))
    expect(readlinkSync(installed.globalLinkPath!)).toBe(installed.launcherPath)

    const again = await installGlobalCliSymlink(paths, {
      platform: 'darwin',
      targetDir,
      execPath: process.execPath,
      cliBinPath: '/opt/cowoo/cli/dist/bin.js'
    })
    expect(again.installed).toBe(true)
  })

  it('refuses to overwrite an unrelated file at the target symlink path', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-cli-conflict-home-'))
    const targetDir = mkdtempSync(join(tmpdir(), 'cowoo-cli-conflict-bin-'))
    tempDirs.push(home, targetDir)
    const paths = resolveCowooPaths(home)
    const existing = join(targetDir, 'cowoo')
    writeFileSync(existing, '#!/bin/sh\necho unrelated\n')

    const status = await inspectGlobalCliInstall(paths, { platform: 'darwin', targetDir })
    expect(status.conflict).toBe(true)
    expect(status.installed).toBe(false)

    await expect(
      installGlobalCliSymlink(paths, {
        platform: 'darwin',
        targetDir,
        execPath: process.execPath,
        cliBinPath: '/opt/cowoo/cli/dist/bin.js'
      })
    ).rejects.toThrow('Refusing to overwrite')
  })
})
