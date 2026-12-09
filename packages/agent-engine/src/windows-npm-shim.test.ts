import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readEngineVersion } from './engine-cli-probe.js'
import { resolveCliExecutable } from './resolve-cli-executable.js'
import { resolveWindowsNpmShim } from './windows-npm-shim.js'

it.skipIf(process.platform !== 'win32')(
  'finds and launches a verified npm entry without executing the batch shim',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-npm-shim-'))
    try {
      const pkg = join(root, 'node_modules', '@fixture', 'example')
      const target = join(pkg, 'cli.mjs')
      const shim = join(root, 'example.CMD')
      await mkdir(pkg, { recursive: true })
      await writeFile(
        join(pkg, 'package.json'),
        JSON.stringify({ name: '@fixture/example', bin: 'cli.mjs' })
      )
      await writeFile(target, 'console.log("example 1.0.0")')
      await writeFile(
        shim,
        'exit /b 99\r\nENDLOCAL & "%_prog%" "%dp0%\\node_modules\\@fixture\\example\\cli.mjs" %*\r\n'
      )
      expect(await resolveWindowsNpmShim(shim)).toBe(target)
      expect(await resolveCliExecutable('example', undefined, { Path: root })).toBe(target)
      expect(await readEngineVersion(target)).toBe('example 1.0.0')

      await writeFile(
        join(pkg, 'package.json'),
        JSON.stringify({ name: '@fixture/example', bin: 'other.mjs' })
      )
      expect(await resolveCliExecutable('example', undefined, { Path: root })).toBeNull()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
