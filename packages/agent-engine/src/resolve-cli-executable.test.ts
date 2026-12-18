import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const tempDirs: string[] = []

afterEach(() => {
  vi.resetModules()
  vi.doUnmock('node:os')
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('resolveCliExecutable opencode fallback', () => {
  it('falls back to ~/.opencode/bin/opencode when opencode is not on PATH', async () => {
    const fakeHome = mkdtempSync(join(tmpdir(), 'cowoo-opencode-home-'))
    tempDirs.push(fakeHome)
    const binDir = join(fakeHome, '.opencode', 'bin')
    mkdirSync(binDir, { recursive: true })
    const binaryName = process.platform === 'win32' ? 'opencode.exe' : 'opencode'
    const binaryPath = join(binDir, binaryName)
    writeFileSync(binaryPath, '#!/bin/sh\necho opencode v2.6.4\n')
    if (process.platform !== 'win32') {
      chmodSync(binaryPath, 0o755)
    }

    vi.doMock('node:os', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:os')>()
      return { ...actual, homedir: () => fakeHome }
    })

    const { resolveCliExecutable } = await import('./resolve-cli-executable.js')
    const resolved = await resolveCliExecutable('opencode', undefined, { PATH: '' })
    expect(resolved).toBe(binaryPath)
  })
})
