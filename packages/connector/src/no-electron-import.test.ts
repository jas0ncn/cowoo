import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)))

function collectTsFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      results.push(full)
    }
  }
  return results
}

describe('pure Node package invariants', () => {
  it('forbids importing electron inside packages/shared, packages/connector, and packages/daemon', () => {
    const packagesToCheck = ['packages/shared/src', 'packages/connector/src', 'packages/daemon/src']
    const forbidden = /\b(?:import|require)\b[^;\n]*['"]electron['"]/
    const violations: string[] = []

    for (const rel of packagesToCheck) {
      for (const file of collectTsFiles(join(repoRoot, rel))) {
        const content = readFileSync(file, 'utf8')
        if (forbidden.test(content)) {
          violations.push(file)
        }
      }
    }

    expect(violations).toEqual([])
  })
})
