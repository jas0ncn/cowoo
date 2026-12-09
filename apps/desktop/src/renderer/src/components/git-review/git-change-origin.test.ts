import type { GitFileAttributionSummary } from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { formatChangeFileTooltip, resolveChangeOriginBadge } from './git-change-origin'

const mockT = ((_key: string, defaultValue: string, options?: Record<string, string>) => {
  if (!options) return defaultValue
  return defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k: string) => options[k] ?? '')
}) as unknown as TFunction

function makeAttribution(overrides: Partial<GitFileAttributionSummary>): GitFileAttributionSummary {
  return {
    authorKind: 'agent',
    agentId: 'ag-1',
    agentName: 'Developer',
    threadId: 'th-1',
    threadTitle: 'Refactor auth',
    isDirectThread: false,
    messageId: 'm-1',
    linesChanged: 5,
    updatedAt: 1000,
    ...overrides
  }
}

describe('resolveChangeOriginBadge', () => {
  it('marks direct-chat edits from the current thread as current direct', () => {
    const badge = resolveChangeOriginBadge(
      makeAttribution({ threadId: 'th-dm', threadTitle: 'Developer', isDirectThread: true }),
      'th-dm',
      mockT
    )
    expect(badge).toEqual({
      label: 'This direct chat',
      tooltipSource: 'This direct chat',
      isCurrentDirect: true
    })
  })

  it('labels direct-chat edits from another direct thread with generic direct label', () => {
    const badge = resolveChangeOriginBadge(
      makeAttribution({ threadId: 'th-dm-other', threadTitle: 'Other', isDirectThread: true }),
      'th-dm',
      mockT
    )
    expect(badge).toEqual({
      label: 'Direct chat',
      tooltipSource: 'Direct chat',
      isCurrentDirect: false
    })
  })

  it('uses trimmed task thread title for non-direct task edits', () => {
    const badge = resolveChangeOriginBadge(
      makeAttribution({
        threadId: 'th-task',
        threadTitle: '  Fix login flow  ',
        isDirectThread: false
      }),
      'th-dm',
      mockT
    )
    expect(badge).toEqual({
      label: 'Fix login flow',
      tooltipSource: 'Fix login flow',
      isCurrentDirect: false
    })
  })

  it('returns null when the source task thread was deleted or title is blank', () => {
    expect(
      resolveChangeOriginBadge(
        makeAttribution({ threadTitle: null, isDirectThread: false }),
        'th-dm',
        mockT
      )
    ).toBeNull()
    expect(
      resolveChangeOriginBadge(
        makeAttribution({ threadTitle: '   ', isDirectThread: false }),
        'th-dm',
        mockT
      )
    ).toBeNull()
    expect(resolveChangeOriginBadge(null, 'th-dm', mockT)).toBeNull()
    expect(resolveChangeOriginBadge(undefined, 'th-dm', mockT)).toBeNull()
  })
})

describe('formatChangeFileTooltip', () => {
  it('formats multiline path and origin source or falls back to plain path', () => {
    expect(
      formatChangeFileTooltip(
        'src/app.ts',
        { label: 'This direct chat', tooltipSource: 'This direct chat', isCurrentDirect: true },
        mockT
      )
    ).toBe('src/app.ts\nFrom: This direct chat')

    expect(formatChangeFileTooltip('src/app.ts', null, mockT)).toBe('src/app.ts')
  })
})
