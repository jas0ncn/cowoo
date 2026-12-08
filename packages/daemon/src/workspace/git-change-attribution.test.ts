import type { Agent, Project, Thread } from '@cowoo/shared'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import {
  listFileLineAttributions,
  listRepoAttributionSummaries,
  pruneRepoAttributions,
  subtractLineRanges
} from './git-change-attribution-store.js'
import {
  captureWorkspaceGitSnapshot,
  computeEditedLineDiff,
  recordAgentTurnAttribution,
  recordHumanFileSaveAttribution,
  resolveRepoHeadSha,
  resolveRepoRealpath
} from './git-change-attribution-tracker.js'
import { resolveGitBinary } from './git-command-runner.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function git(cwd: string, args: string[]): string {
  return execFileSync(resolveGitBinary(), ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Tester',
      GIT_AUTHOR_EMAIL: 'tester@cowoo.dev',
      GIT_COMMITTER_NAME: 'Tester',
      GIT_COMMITTER_EMAIL: 'tester@cowoo.dev'
    }
  })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('git change attribution', () => {
  it('computes exact line diffs and subtracts overlapping line ranges cleanly', () => {
    const diff = computeEditedLineDiff('a\nb\nc\nd\n', 'a\nb2\nc\nd\ne\n')
    expect(diff.ranges).toEqual([
      { side: 'new', start: 2, end: 2 },
      { side: 'new', start: 5, end: 5 },
      { side: 'old', start: 2, end: 2 }
    ])
    expect(diff.remapLine(3)).toBe(3)
    expect(diff.remapLine(4)).toBe(4)

    const remaining = subtractLineRanges(
      [{ side: 'new', start: 10, end: 30 }],
      [{ side: 'new', start: 15, end: 20 }]
    )
    expect(remaining).toEqual([
      { side: 'new', start: 10, end: 14 },
      { side: 'new', start: 21, end: 30 }
    ])
  })

  it('tracks multi-agent edits across threads on the same file plus human edits', () => {
    const root = makeTempDir('cowoo-attr-test-')
    const repoDir = join(root, 'repo')
    const db = new CowooDatabase(join(root, 'cowoo.db'))
    try {
      git(root, ['init', '-b', 'main', repoDir])
      const file = join(repoDir, 'app.ts')
      writeFileSync(file, 'line 1\nline 2\nline 3\nline 4\nline 5\n', 'utf8')
      git(repoDir, ['add', 'app.ts'])
      git(repoDir, ['commit', '-m', 'init'])

      const now = Date.now()
      db.db
        .prepare(
          `INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
           VALUES ('proj-1', 'Demo', ?, 'local', ?, ?)`
        )
        .run(JSON.stringify([{ name: 'repo', path: repoDir, isGit: true }]), now, now)

      const insertAgent = db.db.prepare(
        `INSERT INTO agents (id, scope, project_id, name, scope_summary, engine, transport, config_json, created_at, updated_at)
         VALUES (?, 'project', 'proj-1', ?, '', 'claude', 'claude-sdk', '{}', ?, ?)`
      )
      insertAgent.run('ag-backend', 'Backend', now, now)
      insertAgent.run('ag-frontend', 'Frontend', now, now)

      const insertThread = db.db.prepare(
        `INSERT INTO threads (id, project_id, direct_agent_id, title, workspace_mode, worktrees_json, status, created_at, updated_at)
         VALUES (?, 'proj-1', ?, ?, 'local', '[]', 'idle', ?, ?)`
      )
      insertThread.run('th-group', null, 'Refactor Git Review', now, now)
      insertThread.run('th-dm', 'ag-frontend', 'Frontend', now, now)

      const project: Project = {
        id: 'proj-1',
        name: 'Demo',
        repos: [{ name: 'repo', path: repoDir, isGit: true }],
        defaultWorkspaceMode: 'local',
        createdAt: now,
        updatedAt: now
      }
      const groupThread: Thread = {
        id: 'th-group',
        projectId: 'proj-1',
        title: 'Refactor Git Review',
        workspaceMode: 'local',
        worktrees: [],
        pinned: false,
        status: 'idle',
        createdAt: now,
        updatedAt: now
      }
      const dmThread: Thread = {
        id: 'th-dm',
        projectId: 'proj-1',
        directAgentId: 'ag-frontend',
        title: 'Frontend',
        workspaceMode: 'local',
        worktrees: [],
        pinned: false,
        status: 'idle',
        createdAt: now,
        updatedAt: now
      }

      // Turn 1: Backend edits line 2 in Group Thread
      const snap1 = captureWorkspaceGitSnapshot(project, groupThread)
      writeFileSync(file, 'line 1\nline 2 by backend\nline 3\nline 4\nline 5\n', 'utf8')
      recordAgentTurnAttribution(db.db, snap1, {
        project,
        thread: groupThread,
        agentId: 'ag-backend' as Agent['id'],
        messageId: 'msg-1'
      })

      // Turn 2: Frontend edits line 5 in Direct Chat
      const snap2 = captureWorkspaceGitSnapshot(project, dmThread)
      writeFileSync(file, 'line 1\nline 2 by backend\nline 3\nline 4\nline 5 by frontend\n', 'utf8')
      recordAgentTurnAttribution(db.db, snap2, {
        project,
        thread: dmThread,
        agentId: 'ag-frontend' as Agent['id'],
        messageId: 'msg-2'
      })

      // Human edit on line 3 in Cowoo file editor
      recordHumanFileSaveAttribution(db.db, {
        projectId: 'proj-1',
        threadId: 'th-group',
        canonicalFilePath: resolveRepoRealpath(file),
        beforeContent: 'line 1\nline 2 by backend\nline 3\nline 4\nline 5 by frontend\n',
        afterContent: 'line 1\nline 2 by backend\nline 3 by human\nline 4\nline 5 by frontend\n'
      })

      const repoReal = resolveRepoRealpath(repoDir)
      const headSha = resolveRepoHeadSha(repoDir)
      const summaries = listRepoAttributionSummaries(db.db, repoReal, headSha).get('app.ts') ?? []
      expect(summaries).toHaveLength(3)
      expect(summaries.find((s) => s.agentId === 'ag-backend')).toMatchObject({
        agentName: 'Backend',
        threadId: 'th-group',
        threadTitle: 'Refactor Git Review',
        isDirectThread: false,
        messageId: 'msg-1'
      })
      expect(summaries.find((s) => s.agentId === 'ag-frontend')).toMatchObject({
        agentName: 'Frontend',
        threadId: 'th-dm',
        isDirectThread: true,
        messageId: 'msg-2'
      })

      const lineAttrs = listFileLineAttributions(db.db, repoReal, 'app.ts', headSha)
      expect(lineAttrs.find((l) => l.side === 'new' && l.startLine === 2)?.agentName).toBe(
        'Backend'
      )
      expect(lineAttrs.find((l) => l.side === 'new' && l.startLine === 3)?.authorKind).toBe('human')
      expect(lineAttrs.find((l) => l.side === 'new' && l.startLine === 5)?.agentName).toBe(
        'Frontend'
      )

      pruneRepoAttributions(db.db, repoReal, 'older-head', new Set(), now)
      expect(listRepoAttributionSummaries(db.db, repoReal, headSha).get('app.ts')).toHaveLength(3)

      pruneRepoAttributions(db.db, repoReal, headSha, new Set(), Number.MAX_SAFE_INTEGER)
      expect(listRepoAttributionSummaries(db.db, repoReal, headSha).has('app.ts')).toBe(false)
    } finally {
      db.close()
    }
  })
})
