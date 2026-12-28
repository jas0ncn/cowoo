import { describe, expect, it } from 'vitest'
import { computeStructuredDiff } from './structured-data-diff'

describe('computeStructuredDiff', () => {
  it('diffs nested JSON objects and arrays with key paths and summary counts', async () => {
    const before = JSON.stringify({
      theme: { primary: '#2563eb', radius: 6 },
      features: ['slider', 'inline'],
      deprecated: true
    })
    const after = JSON.stringify({
      theme: { primary: '#0ea5e9', radius: 6, surface: 'muted' },
      features: ['slider', 'split', 'sync']
    })

    const result = await computeStructuredDiff(before, after, 'json')
    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.modified).toBe(2)
    expect(result.added).toBe(2)
    expect(result.removed).toBe(1)
    expect(result.unchanged).toBe(2)
    expect(result.entries).toContainEqual({
      path: 'theme.primary',
      kind: 'modified',
      before: '"#2563eb"',
      after: '"#0ea5e9"'
    })
    expect(result.entries).toContainEqual({
      path: 'theme.surface',
      kind: 'added',
      after: '"muted"'
    })
    expect(result.entries).toContainEqual({
      path: 'features[1]',
      kind: 'modified',
      before: '"inline"',
      after: '"split"'
    })
    expect(result.entries).toContainEqual({
      path: 'features[2]',
      kind: 'added',
      after: '"sync"'
    })
    expect(result.entries).toContainEqual({
      path: 'deprecated',
      kind: 'removed',
      before: 'true'
    })
  })

  it('diffs YAML documents cleanly and reports parse errors gracefully', async () => {
    const beforeYaml = 'pipeline:\n  retries: 2\n  timeout: 30\n'
    const afterYaml = 'pipeline:\n  retries: 4\n  timeout: 30\n  cache: true\n'
    const ok = await computeStructuredDiff(beforeYaml, afterYaml, 'yaml')
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.modified).toBe(1)
      expect(ok.added).toBe(1)
      expect(ok.removed).toBe(0)
    }

    const broken = await computeStructuredDiff('{ invalid', '{}', 'json')
    expect(broken.ok).toBe(false)
  })
})
