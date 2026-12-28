import {
  THREAD_WORKSPACE_TREE_PREFIX,
  artifactActorKey,
  buildArtifactMemberGroups,
  buildArtifactTimelineTurns,
  type Agent,
  type ThreadArtifact
} from '@cowoo/shared'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ArtifactsByMemberView } from './ArtifactsByMemberView'
import { ArtifactsSearchBar } from './ArtifactsSearchBar'
import { ArtifactsTimelineView } from './ArtifactsTimelineView'
import {
  filterArtifactMemberGroups,
  filterArtifacts,
  filterArtifactTimelineTurns
} from './artifact-list-selectors'

vi.hoisted(() => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', { localStorage: storage })
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params?.count !== undefined
        ? `${key}:${String(params.count)}`
        : params?.actor
          ? `${key}:${String(params.actor)}`
          : key,
    i18n: { language: 'en' }
  })
}))

const devAgent: Agent = {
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

const pmAgent: Agent = {
  ...devAgent,
  id: 'agent-pm',
  name: 'PM'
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
    sizeBytes: 256,
    mtimeMs: 1000,
    status: 'modified',
    createdByKind: 'agent',
    createdByAgentId: 'agent-pm',
    createdAt: 900,
    createdTurnId: 't1',
    createdMessageId: 'm1',
    updatedByKind: 'agent',
    updatedByAgentId: 'agent-pm',
    updatedAt: 1000,
    latestTurnId: 't1',
    latestMessageId: 'm1',
    lineage: [],
    ...overrides
  }
}

const actorLabel = (kind: ThreadArtifact['updatedByKind'], agentId: string | null) =>
  [devAgent, pmAgent].find((a) => a.id === agentId)?.name ?? kind

describe('ArtifactsByMemberView and ArtifactsSearchBar', () => {
  const items: ThreadArtifact[] = [
    makeArtifact({
      id: 'pm-1',
      fileName: 'prd.md',
      logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/design/prd.md`,
      displayPath: './design/prd.md',
      updatedByKind: 'agent',
      updatedByAgentId: 'agent-pm',
      updatedAt: 1_700_000_100_000
    }),
    makeArtifact({
      id: 'dev-1',
      fileName: 'App.tsx',
      logicalPath: 'cowoo/src/App.tsx',
      displayPath: 'cowoo/src/App.tsx',
      category: 'code',
      isDeliverable: false,
      extension: '.tsx',
      updatedByKind: 'agent',
      updatedByAgentId: 'agent-dev',
      updatedAt: 1_700_000_500_000
    }),
    makeArtifact({
      id: 'local-1',
      fileName: 'package.json',
      logicalPath: 'cowoo/package.json',
      displayPath: 'cowoo/package.json',
      category: 'code',
      isDeliverable: false,
      extension: '.json',
      updatedByKind: 'local',
      updatedByAgentId: null,
      updatedAt: 1_700_000_050_000
    })
  ]

  it('renders collapsible member groups sorted by latest output with row timestamps and no duplicate row avatars', () => {
    const groups = buildArtifactMemberGroups(items)
    const html = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ArtifactsByMemberView, {
          groups,
          agents: [devAgent, pmAgent],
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

    expect(html.indexOf('data-artifact-member-group="agent:agent-dev"')).toBeLessThan(
      html.indexOf('data-artifact-member-group="agent:agent-pm"')
    )
    expect(html).toContain('aria-expanded="true"')
    expect(html).not.toContain('bg-card')
    expect(html).toContain('h-7')
    expect(html).toContain('ml-2 space-y-0.5 border-l border-border/80 pt-0.5 pl-1.5')
    expect(html).toContain('<span>1</span>')
    expect(html).toContain('<time')
    expect(html).not.toContain('data-artifact-actor-meta=')
  })

  it('renders smart search member quick-pick chips and selected @member token pills', () => {
    const groups = buildArtifactMemberGroups(items)
    const html = renderToStaticMarkup(
      createElement(ArtifactsSearchBar, {
        query: 'prd',
        selectedActorKeys: [artifactActorKey('agent', 'agent-pm')],
        memberGroups: groups,
        agents: [devAgent, pmAgent],
        actorLabel,
        showSuggestions: true,
        onQuery: () => {},
        onToggleActor: () => {},
        onClearAll: () => {}
      })
    )

    expect(html).toContain('data-artifact-actor-chip="agent:agent-pm"')
    expect(html).toContain('@PM')
    expect(html).toContain('data-artifacts-member-suggestions')
    expect(html).toContain('data-artifact-member-suggest="agent:agent-dev"')
    expect(html).toContain('data-artifact-member-suggest="local"')
  })

  it('filters artifacts by @member chips combined with filename keywords', () => {
    const filtered = filterArtifacts(items, {
      coreOnly: false,
      category: null,
      query: 'App',
      actorKeys: [artifactActorKey('agent', 'agent-dev')],
      actorLabel
    })
    expect(filtered.map((item) => item.id)).toEqual(['dev-1'])

    const byAtName = filterArtifacts(items, {
      coreOnly: false,
      category: null,
      query: '@pm',
      actorLabel
    })
    expect(byAtName.map((item) => item.id)).toEqual(['pm-1'])
  })

  it('shows historical participants in member and timeline views and matches them in @member search', () => {
    const multiOwner = makeArtifact({
      id: 'shared-spec',
      fileName: 'spec.md',
      logicalPath: `${THREAD_WORKSPACE_TREE_PREFIX}/spec.md`,
      displayPath: './spec.md',
      status: 'modified',
      createdByKind: 'agent',
      createdByAgentId: 'agent-pm',
      createdAt: 1_700_000_100_000,
      createdTurnId: 't1',
      createdMessageId: 'm1',
      updatedByKind: 'agent',
      updatedByAgentId: 'agent-dev',
      updatedAt: 1_700_000_300_000,
      latestTurnId: 't3',
      latestMessageId: 'm3',
      lineage: [
        {
          id: 'e1',
          turnId: 't1',
          messageId: 'm1',
          authorKind: 'agent',
          agentId: 'agent-pm',
          action: 'added',
          occurredAt: 1_700_000_100_000
        },
        {
          id: 'e2',
          turnId: 't2',
          messageId: 'm2',
          authorKind: 'agent',
          agentId: 'agent-dev',
          action: 'modified',
          occurredAt: 1_700_000_200_000
        },
        {
          id: 'e3',
          turnId: 't3',
          messageId: 'm3',
          authorKind: 'agent',
          agentId: 'agent-dev',
          action: 'modified',
          occurredAt: 1_700_000_300_000
        }
      ]
    })

    const groups = buildArtifactMemberGroups([multiOwner])
    expect(
      groups.map((group) => [group.memberKey, group.artifacts.length, group.artifacts[0]?.status])
    ).toEqual([
      ['agent:agent-dev', 1, 'modified'],
      ['agent:agent-pm', 1, 'added']
    ])

    const turns = buildArtifactTimelineTurns([multiOwner])
    expect(turns.map((turn) => [turn.turnKey, turn.agentId, turn.artifacts[0]?.status])).toEqual([
      ['t3', 'agent-dev', 'modified'],
      ['t2', 'agent-dev', 'modified'],
      ['t1', 'agent-pm', 'added']
    ])

    const timelineHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(ArtifactsTimelineView, {
          turns,
          agents: [devAgent, pmAgent],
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
    expect(timelineHtml).toContain('id="artifact-row-turn-t1-shared-spec"')
    expect(timelineHtml).toContain('id="artifact-row-turn-t2-shared-spec"')
    expect(timelineHtml).toContain('id="artifact-row-turn-t3-shared-spec"')
    expect(timelineHtml).toContain('data-artifact-action="added"')
    expect(timelineHtml).toContain('data-artifact-action="modified"')

    // Historical creator PM is matched by @PM search and actor chip filter
    expect(
      filterArtifacts([multiOwner], {
        coreOnly: false,
        category: null,
        query: '@pm',
        actorLabel
      }).map((item) => item.id)
    ).toEqual(['shared-spec'])

    expect(
      filterArtifacts([multiOwner], {
        coreOnly: false,
        category: null,
        query: '',
        actorKeys: ['agent:agent-pm'],
        actorLabel
      }).map((item) => item.id)
    ).toEqual(['shared-spec'])

    expect(
      filterArtifactMemberGroups(groups, {
        query: '',
        actorKeys: ['agent:agent-pm'],
        actorLabel
      }).map((group) => group.memberKey)
    ).toEqual(['agent:agent-pm'])

    expect(
      filterArtifactTimelineTurns(turns, {
        query: '@pm',
        actorKeys: [],
        actorLabel
      }).map((turn) => turn.turnKey)
    ).toEqual(['t1'])
  })
})
