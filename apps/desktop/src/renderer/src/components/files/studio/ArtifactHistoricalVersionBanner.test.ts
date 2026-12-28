import type { ArtifactRevisionSummary, ThreadArtifact } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { openToolTab, type WorkspaceTabs } from '@/state/workspace-tool-tabs'
import { ArtifactHistoricalVersionBanner } from './ArtifactHistoricalVersionBanner'

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params?.version !== undefined
        ? `${key}:${String(params.version)}${params.latest !== undefined ? `/${String(params.latest)}` : ''}`
        : key,
    i18n: { language: 'en' }
  })
}))

const sampleArtifact: ThreadArtifact = {
  id: 'art-1',
  threadId: 'thread-1',
  projectId: 'project-1',
  logicalPath: 'docs/report.md',
  displayPath: './docs/report.md',
  fileName: 'report.md',
  directory: './docs',
  extension: '.md',
  category: 'doc',
  isDeliverable: true,
  revisionCount: 3,
  sizeBytes: 120,
  mtimeMs: 3000,
  status: 'modified',
  createdByKind: 'agent',
  createdByAgentId: 'agent-a',
  createdAt: 1000,
  createdTurnId: 't1',
  createdMessageId: 'm1',
  updatedByKind: 'agent',
  updatedByAgentId: 'agent-b',
  updatedAt: 3000,
  latestTurnId: 't3',
  latestMessageId: 'm3',
  lineage: []
}

const historicalRev: ArtifactRevisionSummary = {
  id: 'rev-1',
  artifactId: 'art-1',
  revNum: 1,
  sizeBytes: 100,
  mimeType: 'text/markdown',
  hasBlob: true,
  authorKind: 'agent',
  agentId: 'agent-a',
  turnId: 't1',
  createdAt: 1_700_000_000_000
}

describe('ArtifactHistoricalVersionBanner and revision tab navigation', () => {
  it('renders prominent non-latest notice with compare, restore, and return-to-latest actions', () => {
    const html = renderToStaticMarkup(
      createElement(ArtifactHistoricalVersionBanner, {
        projectId: 'project-1',
        threadId: 'thread-1',
        artifact: sampleArtifact,
        revision: historicalRev,
        latestRevNum: 3,
        archived: false,
        onReturnToLatest: () => {},
        onCompare: () => {}
      })
    )

    expect(html).toContain('data-historical-version-banner')
    expect(html).toContain('data-viewing-rev="1"')
    expect(html).toContain('data-latest-rev="3"')
    expect(html).toContain('studio.viewingHistoricalBanner:1/3')
    expect(html).toContain('flex-[1_1_16rem]')
    expect(html).toContain('max-w-full flex-wrap')
    expect(html).toContain('data-historical-compare-btn')
    expect(html).toContain('data-historical-restore-btn')
    expect(html).toContain('data-historical-return-latest-btn')
    expect(html).toContain('studio.viewLatest:3')
  })

  it('hides restore when archived and renders nothing when viewing latest', () => {
    const archivedHtml = renderToStaticMarkup(
      createElement(ArtifactHistoricalVersionBanner, {
        projectId: 'project-1',
        threadId: 'thread-1',
        artifact: sampleArtifact,
        revision: historicalRev,
        latestRevNum: 3,
        archived: true,
        canCompare: false,
        onReturnToLatest: () => {},
        onCompare: () => {}
      })
    )
    expect(archivedHtml).toContain('data-historical-return-latest-btn')
    expect(archivedHtml).not.toContain('data-historical-restore-btn')
    expect(archivedHtml).not.toContain('data-historical-compare-btn')

    const latestHtml = renderToStaticMarkup(
      createElement(ArtifactHistoricalVersionBanner, {
        projectId: 'project-1',
        threadId: 'thread-1',
        artifact: sampleArtifact,
        revision: null,
        latestRevNum: 3,
        archived: false,
        onReturnToLatest: () => {},
        onCompare: () => {}
      })
    )
    expect(latestHtml).toBe('')
  })

  it('increments revisionRequestSeq on each revision target open and reset', () => {
    const empty: WorkspaceTabs = { toolTabs: [], activeToolTab: 'home' }
    const first = openToolTab(empty, {
      kind: 'file',
      projectId: 'p1',
      threadId: 't1',
      path: 'docs/report.md',
      revisionTarget: { turnId: 'turn-1', occurredAt: 1000, authorKind: 'agent', agentId: 'a' }
    })
    expect(first.toolTabs[0]).toMatchObject({
      kind: 'file',
      revisionRequestSeq: 1,
      revisionTarget: { turnId: 'turn-1', occurredAt: 1000 }
    })

    const second = openToolTab(first, {
      kind: 'file',
      projectId: 'p1',
      threadId: 't1',
      path: 'docs/report.md',
      revisionTarget: null
    })
    expect(second.toolTabs[0]).toMatchObject({
      kind: 'file',
      revisionRequestSeq: 2,
      revisionTarget: null
    })
  })
})
