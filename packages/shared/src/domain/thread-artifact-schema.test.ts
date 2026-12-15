import { describe, expect, it } from 'vitest'
import {
  buildArtifactTimelineTurns,
  classifyArtifactCategory,
  isSystemGarbagePath,
  type ThreadArtifact
} from './thread-artifact-schema.js'
import { displayWorkspacePath, stripThreadWorkspacePrefix } from './workspace-file-schema.js'

describe('artifact classification', () => {
  it('classifies deliverables and filters noise independently from scripts and archives', () => {
    expect(
      ['docs/plan.MD', 'app.html', 'photo.png', 'clip.mp4', 'diagram.svg', 'metrics.csv'].map(
        classifyArtifactCategory
      )
    ).toEqual(['doc', 'web', 'image', 'video', 'chart', 'data'])
    for (const path of [
      '.DS_Store',
      'src/.credentials/notes.md',
      'vendor/lib/index.html',
      'Thumbs.db',
      'report.log'
    ])
      expect(isSystemGarbagePath(path)).toBe(true)
    for (const path of ['script.ts', 'release.zip', 'notes.bin']) {
      expect(isSystemGarbagePath(path)).toBe(false)
      expect(classifyArtifactCategory(path)).toBeNull()
    }
    expect(stripThreadWorkspacePrefix('__cowoo_workspace__/docs/plan.md')).toBe('docs/plan.md')
    expect(displayWorkspacePath('__cowoo_workspace__/docs/plan.md', 'docs')).toBe('./docs/plan.md')
  })

  it('projects the latest artifact once and deduplicates earlier turn hints', () => {
    const artifact: ThreadArtifact = {
      id: 'a',
      threadId: 'thread',
      projectId: 'project',
      logicalPath: 'docs/plan.md',
      displayPath: './docs/plan.md',
      fileName: 'plan.md',
      directory: './docs',
      extension: '.md',
      category: 'doc',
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
      lineage: [
        {
          id: '1',
          turnId: 'previous',
          occurredAt: 100,
          messageId: 'published-a',
          authorKind: 'agent',
          agentId: 'a',
          action: 'added'
        },
        {
          id: '2',
          turnId: 'previous',
          occurredAt: 120,
          messageId: 'published-a',
          authorKind: 'agent',
          agentId: 'a',
          action: 'modified'
        },
        {
          id: '3',
          turnId: 'latest',
          occurredAt: 200,
          messageId: 'published-b',
          authorKind: 'agent',
          agentId: 'b',
          action: 'modified'
        }
      ]
    }
    expect(buildArtifactTimelineTurns([artifact])).toMatchObject([
      { turnKey: 'latest', artifacts: [artifact], movedToLaterTurns: [] },
      {
        turnKey: 'previous',
        artifacts: [],
        movedToLaterTurns: [{ artifactId: 'a', latestTurnKey: 'latest' }]
      }
    ])
  })
})
