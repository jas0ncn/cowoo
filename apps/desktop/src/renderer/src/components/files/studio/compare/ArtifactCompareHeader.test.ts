import type { ArtifactRevisionSummary } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ArtifactCompareHeader } from './ArtifactCompareHeader'
import { ArtifactDocumentCompareView } from './ArtifactDocumentCompareView'

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
  vi.stubGlobal('document', {
    documentElement: { dataset: {}, style: {}, classList: { contains: () => false } }
  })
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params?.version !== undefined ? `${key}:${String(params.version)}` : key
  })
}))

const sampleRevision: ArtifactRevisionSummary = {
  id: 'rev-1',
  artifactId: 'art-1',
  revNum: 1,
  sizeBytes: 120,
  mimeType: 'text/plain',
  hasBlob: true,
  authorKind: 'agent',
  agentId: 'agent-1',
  turnId: 'turn-1',
  createdAt: 1000
}

describe('ArtifactCompareHeader and ArtifactDocumentCompareView', () => {
  it('renders unified compare header with mode tabs, summary, restore, and exit actions', () => {
    const html = renderToStaticMarkup(
      createElement(ArtifactCompareHeader, {
        revision: sampleRevision,
        archived: false,
        restoring: false,
        summary: '+2 · -1 · ~3',
        activeMode: 'slider',
        modes: [
          { id: 'slider', label: 'Slider' },
          { id: 'side-by-side', label: 'Side-by-side' }
        ],
        onModeChange: () => {},
        onRestore: () => {},
        onClose: () => {}
      })
    )
    expect(html).toContain('data-artifact-compare-header')
    expect(html).toContain('studio.comparingWith:1')
    expect(html).toContain('+2 · -1 · ~3')
    expect(html).toContain('data-compare-mode="slider"')
    expect(html).toContain('data-compare-mode="side-by-side"')
    expect(html).toContain('studio.restoreVersion:1')
    expect(html).toContain('studio.exitCompare')
  })

  it.each([
    { kind: 'html' as const, marker: 'data-html-compare-view' },
    { kind: 'svg' as const, marker: 'data-svg-compare-view' },
    { kind: 'mermaid' as const, marker: 'data-mermaid-compare-view' },
    { kind: 'markdown' as const, marker: 'data-markdown-compare-view' },
    { kind: 'csv' as const, marker: 'data-csv-compare-view' },
    { kind: 'json' as const, marker: 'data-structured-compare-view' },
    { kind: 'yaml' as const, marker: 'data-structured-compare-view' },
    { kind: null, marker: 'data-text-diff-view' }
  ])('routes $kind documents to the dedicated compare view ($marker)', ({ kind, marker }) => {
    const html = renderToStaticMarkup(
      createElement(ArtifactDocumentCompareView, {
        tab: {
          kind: 'file',
          projectId: 'p1',
          threadId: 't1',
          path: 'sample',
          workspacePath: 'sample'
        },
        threadId: 't1',
        artifactId: 'art-1',
        revision: sampleRevision,
        kind,
        currentContent: '{}',
        logicalPath: 'sample',
        displayPath: 'sample',
        name: 'sample',
        archived: false,
        searchInputRef: { current: null },
        viewStateRef: { current: null },
        onSwitchToSource: () => {},
        onClose: () => {}
      })
    )
    expect(html).toContain(marker)
    expect(html).toContain('data-artifact-compare-header')
  })
})
