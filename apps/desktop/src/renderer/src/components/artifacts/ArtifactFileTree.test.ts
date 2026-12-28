import { THREAD_WORKSPACE_TREE_PREFIX, type Agent, type ThreadArtifact } from '@cowoo/shared'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ArtifactsFilesView } from './ArtifactsFilesView'
import { ArtifactsTimelineView } from './ArtifactsTimelineView'

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params?.actor ? `${key}:${String(params.actor)}` : key,
    i18n: { language: 'en' }
  })
}))

const mockAgent: Agent = {
  id: 'agent-dev',
  projectId: 'project',
  scope: 'project',
  name: 'Developer',
  scopeSummary: 'Full-stack developer',
  engine: 'claude',
  transport: 'claude-sdk',
  model: null,
  config: {},
  createdAt: 1,
  updatedAt: 1
}

function makeArtifact(overrides: Partial<ThreadArtifact> & { id: string }): ThreadArtifact {
  return {
    threadId: 'thread',
    projectId: 'project',
    logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/design/prd.md`,
    displayPath: './design/prd.md',
    fileName: 'prd.md',
    directory: './design',
    extension: '.md',
    category: 'doc',
    isDeliverable: true,
    revisionCount: 1,
    sizeBytes: 512,
    mtimeMs: 1000,
    status: 'modified',
    createdByKind: 'agent',
    createdByAgentId: 'agent-dev',
    createdAt: 900,
    createdTurnId: 't1',
    createdMessageId: 'm1',
    updatedByKind: 'agent',
    updatedByAgentId: 'agent-dev',
    updatedAt: 1000,
    latestTurnId: 't1',
    latestMessageId: 'm1',
    lineage: [],
    ...overrides
  }
}

const actorLabel = (kind: ThreadArtifact['updatedByKind'], agentId: string | null) =>
  agentId === mockAgent.id ? mockAgent.name : kind

describe('ArtifactsFilesView tree and list rendering', () => {
  const sampleArtifacts: ThreadArtifact[] = [
    makeArtifact({
      id: 'ws-notes',
      logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/design/notes.md`,
      displayPath: './design/notes.md',
      fileName: 'notes.md',
      directory: './design',
      status: 'added',
      updatedByKind: 'agent',
      updatedByAgentId: 'agent-dev',
      updatedAt: 200
    }),
    makeArtifact({
      id: 'repo-notes',
      logicalPath: 'cowoo/docs/nested/notes.md',
      displayPath: 'cowoo/docs/nested/notes.md',
      fileName: 'notes.md',
      directory: 'cowoo/docs/nested',
      status: 'modified',
      updatedByKind: 'local',
      updatedByAgentId: null,
      updatedAt: 900
    }),
    makeArtifact({
      id: 'repo-frame-2',
      logicalPath: 'cowoo/assets/frame-2.png',
      displayPath: 'cowoo/assets/frame-2.png',
      fileName: 'frame-2.png',
      directory: 'cowoo/assets',
      category: 'image',
      extension: '.png',
      status: 'modified',
      updatedByKind: 'human',
      updatedByAgentId: null,
      updatedAt: 100
    })
  ]

  it('renders nested WorkspaceFileTree-aligned folders with resting actor badges and no recent-sort controls', () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ArtifactsFilesView, {
          artifacts: sampleArtifacts,
          agents: [mockAgent],
          viewMode: 'tree',
          archived: false,
          selecting: false,
          selected: new Set<string>(),
          actorLabel,
          onOpen: () => {},
          onDismiss: () => {},
          onReference: () => {}
        })
      )
    )

    expect(html).toContain('files.threadWorkspace')
    expect(html).toContain(`data-artifact-tree-folder="${THREAD_WORKSPACE_TREE_PREFIX}"`)
    expect(html).toContain('data-artifact-tree-folder="cowoo/docs/nested"')
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('ml-2 border-l border-border/80 pl-1.5')
    expect(html).toContain('data-artifact-actor-meta="agent"')
    expect(html).toContain('data-artifact-actor-meta="local"')
    expect(html).toContain('data-artifact-actor-meta="human"')
    expect(html).toContain('title="artifactActorAction.added:Developer"')
    expect(html).not.toContain('artifacts.sortRecent')
    expect(html).not.toContain('artifacts.groupByFolder')
  })

  it('renders flat list in natural file order with duplicate disambiguation prefixes', () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ArtifactsFilesView, {
          artifacts: sampleArtifacts,
          agents: [mockAgent],
          viewMode: 'list',
          archived: false,
          selecting: false,
          selected: new Set<string>(),
          actorLabel,
          onOpen: () => {},
          onDismiss: () => {},
          onReference: () => {}
        })
      )
    )

    expect(html).not.toContain('data-artifact-tree-folder=')
    expect(html.indexOf('frame-2.png')).toBeLessThan(html.indexOf('notes.md'))
    expect(html).toContain('design')
    expect(html).toContain('nested')
    expect(html).toContain('data-artifact-actor-meta="agent"')
  })

  it('omits row-level actor badges in timeline view to avoid duplicating the turn header', () => {
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ArtifactsTimelineView, {
          turns: [
            {
              turnKey: 't1',
              turnId: 't1',
              messageId: 'm1',
              authorKind: 'agent',
              agentId: 'agent-dev',
              timestamp: 1000,
              artifacts: [sampleArtifacts[0]!],
              movedToLaterTurns: []
            }
          ],
          agents: [mockAgent],
          threadId: 'thread',
          archived: false,
          selecting: false,
          selected: new Set<string>(),
          actorLabel,
          onOpen: () => {},
          onDismiss: () => {},
          onReference: () => {}
        })
      )
    )

    expect(html).not.toContain('data-artifact-actor-meta=')
  })
})
