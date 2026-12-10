import type { Agent } from '@cowoo/shared'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./ReferenceLabel', () => ({ ReferenceLabel: () => null }))

import { buildComposerMentionDecorations } from './composer-decorations'

const AGENTS = [
  { id: '1', name: 'Lead', scope: 'builtin' },
  { id: '2', name: 'FE', scope: 'project' }
] as unknown as readonly Agent[]

const WORKSPACE = { projectId: 'proj-1', threadId: 'thread-1' }

function collectRanges(set: ReturnType<typeof buildComposerMentionDecorations>['mentions']) {
  const ranges: { from: number; to: number }[] = []
  const cursor = set.iter()
  while (cursor.value) {
    ranges.push({ from: cursor.from, to: cursor.to })
    cursor.next()
  }
  return ranges
}

describe('composer mention decorations', () => {
  it('wraps each structured agent mention as one atomic replacement range', () => {
    const text = '<mention>@Lead<mention> please check'
    const { mentions, marks } = buildComposerMentionDecorations(text, AGENTS, WORKSPACE)
    expect(collectRanges(mentions)).toEqual([{ from: 0, to: '<mention>@Lead<mention>'.length }])
    expect(collectRanges(marks)).toEqual([])
  })

  it('sorts interleaved workspace and structured agent mentions without throwing', () => {
    const text =
      'Check @[file:src%2Fapp.ts] with <mention>@Lead<mention> and @[folder:src] then <mention>@FE<mention>'
    const { mentions } = buildComposerMentionDecorations(text, AGENTS, WORKSPACE)
    const ranges = collectRanges(mentions)
    expect(ranges.map(({ from, to }) => text.slice(from, to))).toEqual([
      '@[file:src%2Fapp.ts]',
      '<mention>@Lead<mention>',
      '@[folder:src]',
      '<mention>@FE<mention>'
    ])
  })

  it('keeps plain @Agent text as a mark while structured mentions stay atomic widgets', () => {
    const text = '<mention>@Lead<mention> ask @FE'
    const { mentions, marks } = buildComposerMentionDecorations(text, AGENTS, WORKSPACE)
    expect(collectRanges(mentions)).toEqual([{ from: 0, to: '<mention>@Lead<mention>'.length }])
    expect(collectRanges(marks).map(({ from, to }) => text.slice(from, to))).toEqual(['@FE'])
  })

  it('ignores mentions inside inline code and fenced code blocks', () => {
    const text = '`<mention>@Lead<mention>`\n```\n@[file:a.ts]\n```'
    const { mentions, marks } = buildComposerMentionDecorations(text, AGENTS, WORKSPACE)
    expect(collectRanges(mentions)).toEqual([])
    expect(collectRanges(marks)).toEqual([])
  })
})
