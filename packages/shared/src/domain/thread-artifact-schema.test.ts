import { describe, expect, it } from 'vitest'
import type { ArtifactRevisionSummary } from './artifact-selection-schema.js'
import {
  artifactActorKey,
  buildArtifactFileTree,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  classifyArtifactCategory,
  disambiguateArtifactNames,
  getArtifactParticipants,
  groupArtifactsByDirectory,
  isDeliverableCategory,
  isProjectConfigPath,
  isSystemGarbagePath,
  matchArtifactRevision,
  sortArtifactsNaturally,
  type ArtifactFileTreeFolderNode,
  type ThreadArtifact
} from './thread-artifact-schema.js'
import {
  THREAD_WORKSPACE_TREE_PREFIX,
  displayWorkspacePath,
  stripThreadWorkspacePrefix
} from './workspace-file-schema.js'

function makeArtifact(overrides: Partial<ThreadArtifact> & { id: string }): ThreadArtifact {
  return {
    threadId: 'thread',
    projectId: 'project',
    logicalPath: 'docs/plan.md',
    displayPath: './docs/plan.md',
    fileName: 'plan.md',
    directory: './docs',
    extension: '.md',
    category: 'doc',
    isDeliverable: true,
    revisionCount: 1,
    status: 'modified',
    sizeBytes: 123,
    mtimeMs: 200,
    createdByKind: 'agent',
    createdByAgentId: 'a',
    createdAt: 100,
    createdTurnId: 'previous',
    createdMessageId: 'published-a',
    updatedByKind: 'agent',
    updatedByAgentId: 'b',
    updatedAt: 200,
    latestTurnId: 'latest',
    latestMessageId: 'published-b',
    lineage: [],
    ...overrides
  }
}

function makeRev(
  overrides: Partial<ArtifactRevisionSummary> & { id: string; revNum: number }
): ArtifactRevisionSummary {
  return {
    artifactId: 'art-1',
    sizeBytes: 100,
    mimeType: 'text/markdown',
    hasBlob: true,
    authorKind: 'agent',
    agentId: 'a',
    turnId: null,
    createdAt: 1000,
    ...overrides
  }
}

describe('artifact classification', () => {
  it('classifies deliverables, code, project configs, and other non-garbage files', () => {
    expect(
      [
        'docs/plan.MD',
        'app.html',
        'photo.png',
        'clip.mp4',
        'diagram.svg',
        'metrics.csv',
        'src/app.ts',
        'styles/main.css',
        'Dockerfile',
        'release.zip',
        'notes.bin'
      ].map(classifyArtifactCategory)
    ).toEqual([
      'doc',
      'web',
      'image',
      'video',
      'chart',
      'data',
      'code',
      'code',
      'code',
      'other',
      'other'
    ])

    for (const configPath of [
      'package.json',
      'tsconfig.base.json',
      'apps/desktop/src/shared/i18n/locales/en.json',
      'i18n/zh-CN.json',
      'pnpm-workspace.yaml',
      'vite.config.ts',
      '.github/workflows/ci.yml',
      'docker-compose.dev.yml'
    ]) {
      expect(isProjectConfigPath(configPath)).toBe(true)
      expect(classifyArtifactCategory(configPath)).toBe('code')
      expect(isDeliverableCategory(classifyArtifactCategory(configPath))).toBe(false)
    }

    expect(classifyArtifactCategory('data/report.json')).toBe('data')
    expect(isDeliverableCategory('data')).toBe(true)

    for (const path of [
      '.DS_Store',
      'src/.credentials/notes.md',
      'vendor/lib/index.html',
      'Thumbs.db',
      'report.log',
      '.next/server/page.js'
    ]) {
      expect(isSystemGarbagePath(path)).toBe(true)
    }

    expect(stripThreadWorkspacePrefix('__cowoo_workspace__/docs/plan.md')).toBe('docs/plan.md')
    expect(displayWorkspacePath('__cowoo_workspace__/docs/plan.md', 'docs')).toBe('./docs/plan.md')
  })

  it('expands all lineage turns in timeline order with per-turn action, timestamp, and message jump target', () => {
    const artifact = makeArtifact({
      id: 'a',
      status: 'modified',
      updatedByKind: 'agent',
      updatedByAgentId: 'd',
      updatedAt: 500,
      latestTurnId: 't5',
      latestMessageId: 'm5',
      lineage: [
        {
          id: 'e1',
          turnId: 't1',
          occurredAt: 100,
          messageId: 'm1',
          authorKind: 'agent',
          agentId: 'a',
          action: 'added'
        },
        {
          id: 'e2',
          turnId: 't2',
          occurredAt: 200,
          messageId: 'm2',
          authorKind: 'agent',
          agentId: 'b',
          action: 'modified'
        },
        {
          id: 'e3',
          turnId: 't3',
          occurredAt: 300,
          messageId: 'm3',
          authorKind: 'agent',
          agentId: 'c',
          action: 'modified'
        },
        {
          id: 'e4',
          turnId: 't4',
          occurredAt: 400,
          messageId: 'm4',
          authorKind: 'agent',
          agentId: 'b',
          action: 'modified'
        },
        {
          id: 'e5',
          turnId: 't5',
          occurredAt: 500,
          messageId: 'm5',
          authorKind: 'agent',
          agentId: 'd',
          action: 'modified'
        }
      ]
    })

    const turns = buildArtifactTimelineTurns([artifact])
    expect(
      turns.map((turn) => [turn.turnKey, turn.agentId, turn.timestamp, turn.messageId])
    ).toEqual([
      ['t5', 'd', 500, 'm5'],
      ['t4', 'b', 400, 'm4'],
      ['t3', 'c', 300, 'm3'],
      ['t2', 'b', 200, 'm2'],
      ['t1', 'a', 100, 'm1']
    ])
    expect(turns[4]?.artifacts[0]).toMatchObject({
      id: 'a',
      status: 'added',
      updatedByAgentId: 'a',
      updatedAt: 100,
      latestTurnId: 't1',
      latestMessageId: 'm1'
    })
    expect(turns[0]?.artifacts[0]).toMatchObject({
      id: 'a',
      status: 'modified',
      updatedByAgentId: 'd',
      updatedAt: 500,
      latestTurnId: 't5',
      latestMessageId: 'm5'
    })
    expect(turns.every((turn) => turn.movedToLaterTurns.length === 0)).toBe(true)
  })

  it('deduplicates participating members in member groups while preserving each member latest action and timestamp', () => {
    const artifact = makeArtifact({
      id: 'shared-doc',
      status: 'modified',
      updatedByKind: 'agent',
      updatedByAgentId: 'd',
      updatedAt: 500,
      latestTurnId: 't5',
      latestMessageId: 'm5',
      lineage: [
        {
          id: 'e1',
          turnId: 't1',
          occurredAt: 100,
          messageId: 'm1',
          authorKind: 'agent',
          agentId: 'a',
          action: 'added'
        },
        {
          id: 'e2',
          turnId: 't2',
          occurredAt: 200,
          messageId: 'm2',
          authorKind: 'agent',
          agentId: 'b',
          action: 'modified'
        },
        {
          id: 'e3',
          turnId: 't3',
          occurredAt: 300,
          messageId: 'm3',
          authorKind: 'agent',
          agentId: 'c',
          action: 'modified'
        },
        {
          id: 'e4',
          turnId: 't4',
          occurredAt: 400,
          messageId: 'm4',
          authorKind: 'agent',
          agentId: 'b',
          action: 'modified'
        },
        {
          id: 'e5',
          turnId: 't5',
          occurredAt: 500,
          messageId: 'm5',
          authorKind: 'agent',
          agentId: 'd',
          action: 'modified'
        }
      ]
    })

    const groups = buildArtifactMemberGroups([artifact])
    expect(
      groups.map((group) => ({
        memberKey: group.memberKey,
        latestUpdatedAt: group.latestUpdatedAt,
        count: group.artifacts.length,
        status: group.artifacts[0]?.status,
        turnId: group.artifacts[0]?.latestTurnId
      }))
    ).toEqual([
      { memberKey: 'agent:d', latestUpdatedAt: 500, count: 1, status: 'modified', turnId: 't5' },
      { memberKey: 'agent:b', latestUpdatedAt: 400, count: 1, status: 'modified', turnId: 't4' },
      { memberKey: 'agent:c', latestUpdatedAt: 300, count: 1, status: 'modified', turnId: 't3' },
      { memberKey: 'agent:a', latestUpdatedAt: 100, count: 1, status: 'added', turnId: 't1' }
    ])
    expect(getArtifactParticipants(artifact).map((p) => p.memberKey)).toEqual([
      'agent:a',
      'agent:b',
      'agent:c',
      'agent:d'
    ])
  })

  it('matches historical revisions by turnId, falls back to actor timestamp, and degrades cleanly when missing blob or single version', () => {
    const revisions = [
      makeRev({ id: 'r3', revNum: 3, agentId: 'b', turnId: 't3', createdAt: 3000 }),
      makeRev({
        id: 'r2',
        revNum: 2,
        authorKind: 'local',
        agentId: null,
        turnId: null,
        createdAt: 2050
      }),
      makeRev({ id: 'r1', revNum: 1, agentId: 'a', turnId: 't1', createdAt: 1000 })
    ]

    expect(
      matchArtifactRevision(revisions, {
        turnId: 't1',
        occurredAt: 1000,
        authorKind: 'agent',
        agentId: 'a'
      })
    ).toEqual({ revision: revisions[2], isLatest: false })

    expect(
      matchArtifactRevision(revisions, {
        turnId: 't3',
        occurredAt: 3000,
        authorKind: 'agent',
        agentId: 'b'
      })
    ).toEqual({ revision: revisions[0], isLatest: true })

    expect(
      matchArtifactRevision(revisions, {
        turnId: null,
        occurredAt: 2000,
        authorKind: 'local',
        agentId: null
      })
    ).toEqual({ revision: revisions[1], isLatest: false })

    // Single revision degrades to current
    expect(matchArtifactRevision([revisions[0]!], { turnId: 't1', occurredAt: 1000 })).toEqual({
      revision: null,
      isLatest: true
    })

    // Non-latest revision without blob degrades gracefully instead of jumping to another turn
    const noBlobRevs = [
      revisions[0]!,
      makeRev({
        id: 'r1-nob',
        revNum: 1,
        agentId: 'a',
        turnId: 't1',
        hasBlob: false,
        createdAt: 1000
      })
    ]
    expect(
      matchArtifactRevision(noBlobRevs, {
        turnId: 't1',
        occurredAt: 1000,
        authorKind: 'agent',
        agentId: 'a'
      })
    ).toEqual({ revision: null, isLatest: false })
  })

  it('disambiguates colliding file names with minimal distinguishing directory prefix and ignores repeated artifact ids', () => {
    const a = makeArtifact({ id: '1', fileName: 'index.ts', directory: './apps/web/src' })
    const b = makeArtifact({ id: '2', fileName: 'index.ts', directory: './apps/api/src' })
    const c = makeArtifact({ id: '3', fileName: 'unique.md', directory: './docs' })

    const prefixes = disambiguateArtifactNames([a, b, c, c])
    expect(prefixes.get('1')).toBe('web/src')
    expect(prefixes.get('2')).toBe('api/src')
    expect(prefixes.has('3')).toBe(false)
  })

  it('groups artifacts deterministically by directory with root first', () => {
    const root = makeArtifact({ id: '1', fileName: 'README.md', directory: '.', updatedAt: 100 })
    const design = makeArtifact({
      id: '2',
      fileName: 'prd.md',
      directory: './design',
      updatedAt: 300
    })
    const src = makeArtifact({ id: '3', fileName: 'app.ts', directory: './src', updatedAt: 200 })

    const groups = groupArtifactsByDirectory([src, root, design])
    expect(groups.map((g) => g.directory)).toEqual(['.', './design', './src'])
  })

  it('builds a nested file tree with natural sorting, folders before files, and deep empty folder compaction', () => {
    const items = [
      makeArtifact({
        id: 'f10',
        logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/chapter-10.md`,
        displayPath: './chapter-10.md',
        fileName: 'chapter-10.md',
        updatedAt: 500
      }),
      makeArtifact({
        id: 'f2',
        logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/chapter-2.md`,
        displayPath: './chapter-2.md',
        fileName: 'chapter-2.md',
        updatedAt: 100
      }),
      makeArtifact({
        id: 'nested',
        logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/apps/desktop/src/App.tsx`,
        displayPath: './apps/desktop/src/App.tsx',
        fileName: 'App.tsx',
        updatedAt: 300
      }),
      makeArtifact({
        id: 'alpha',
        logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/design/hero.png`,
        displayPath: './design/hero.png',
        fileName: 'hero.png',
        updatedAt: 50
      })
    ]

    // Single top-level root (__cowoo_workspace__) unwraps its children to avoid wasted indentation.
    const tree = buildArtifactFileTree(items)
    expect(
      tree.map((node) =>
        node.kind === 'folder' ? node.segments.join('/') : node.artifact.fileName
      )
    ).toEqual(['apps/desktop/src', 'design', 'chapter-2.md', 'chapter-10.md'])

    const compacted = tree[0] as ArtifactFileTreeFolderNode
    expect(compacted.path).toBe(`${THREAD_WORKSPACE_TREE_PREFIX}/apps/desktop/src`)
    expect(compacted.children).toHaveLength(1)
    expect(compacted.children[0]?.kind).toBe('file')
  })

  it('keeps multi-root top-level nodes unmerged with thread workspace first', () => {
    const items = [
      makeArtifact({
        id: 'repo-z',
        logicalPath: 'z-repo/packages/core/index.ts',
        displayPath: 'z-repo/packages/core/index.ts',
        fileName: 'index.ts'
      }),
      makeArtifact({
        id: 'repo-a',
        logicalPath: 'a-repo/src/main.ts',
        displayPath: 'a-repo/src/main.ts',
        fileName: 'main.ts'
      }),
      makeArtifact({
        id: 'ws',
        logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/design/prd.md`,
        displayPath: './design/prd.md',
        fileName: 'prd.md'
      })
    ]

    const tree = buildArtifactFileTree(items)
    expect(tree.map((node) => (node.kind === 'folder' ? node.segments.join('/') : ''))).toEqual([
      THREAD_WORKSPACE_TREE_PREFIX,
      'a-repo',
      'z-repo'
    ])
    const wsRoot = tree[0] as ArtifactFileTreeFolderNode
    expect(wsRoot.isThreadWorkspaceRoot).toBe(true)
    // Top-level roots are not merged with their child folders even when single-child.
    expect(wsRoot.segments).toEqual([THREAD_WORKSPACE_TREE_PREFIX])
    const zRoot = tree[2] as ArtifactFileTreeFolderNode
    expect(zRoot.segments).toEqual(['z-repo'])
    const zChild = zRoot.children[0] as ArtifactFileTreeFolderNode
    expect(zChild.segments).toEqual(['packages', 'core'])
  })

  it('sorts flat file list naturally by fileName with displayPath tie-breaker', () => {
    const items = [
      makeArtifact({
        id: '1',
        logicalPath: 'docs/nested/notes.md',
        displayPath: './docs/nested/notes.md',
        fileName: 'notes.md',
        updatedAt: 900
      }),
      makeArtifact({
        id: '2',
        logicalPath: 'design/nested/notes.md',
        displayPath: './design/nested/notes.md',
        fileName: 'notes.md',
        updatedAt: 100
      }),
      makeArtifact({
        id: '3',
        logicalPath: 'assets/frame-10.png',
        displayPath: './assets/frame-10.png',
        fileName: 'frame-10.png',
        updatedAt: 800
      }),
      makeArtifact({
        id: '4',
        logicalPath: 'assets/Frame-2.png',
        displayPath: './assets/Frame-2.png',
        fileName: 'Frame-2.png',
        updatedAt: 50
      })
    ]

    expect(sortArtifactsNaturally(items).map((item) => item.id)).toEqual(['4', '3', '2', '1'])
  })

  it('groups artifacts by latest actor sorted by latest output time descending with zero empty groups', () => {
    const items = [
      makeArtifact({
        id: 'pm-old',
        fileName: 'prd.md',
        updatedByKind: 'agent',
        updatedByAgentId: 'pm',
        updatedAt: 200
      }),
      makeArtifact({
        id: 'dev-new',
        fileName: 'App.tsx',
        updatedByKind: 'agent',
        updatedByAgentId: 'dev',
        updatedAt: 500
      }),
      makeArtifact({
        id: 'pm-new',
        fileName: 'copy.md',
        updatedByKind: 'agent',
        updatedByAgentId: 'pm',
        updatedAt: 400
      }),
      makeArtifact({
        id: 'local-edit',
        fileName: 'package.json',
        updatedByKind: 'local',
        updatedByAgentId: null,
        updatedAt: 100
      })
    ]

    const groups = buildArtifactMemberGroups(items)
    expect(groups.map((group) => group.memberKey)).toEqual([
      artifactActorKey('agent', 'dev'),
      artifactActorKey('agent', 'pm'),
      artifactActorKey('local', null)
    ])
    expect(groups[1]?.artifacts.map((item) => item.id)).toEqual(['pm-new', 'pm-old'])
    expect(buildArtifactMemberGroups([])).toEqual([])
  })
})
