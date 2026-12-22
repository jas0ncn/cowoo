import {
  GitCommitResponseSchema,
  ThreadGitFileDiffResponseSchema,
  ThreadGitStatusResponseSchema
} from '@cowoo/shared'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { startDaemonServer } from './daemon-http-server.js'

const tempDirs: string[] = []

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@cowoo.local'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Cowoo Test'], { cwd: dir, stdio: 'ignore' })
  writeFileSync(join(dir, 'index.ts'), 'export const a = 1\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe('daemon-git-routes', () => {
  it('serves multi-repo status, on-demand diff, stage, unstage, discard, and commit over HTTP', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-git-http-'))
    tempDirs.push(root)
    const home = join(root, 'cowoo-home')
    const parent = join(root, 'multi-parent')
    const apiDir = join(parent, 'services', 'api')
    const webDir = join(parent, 'web')
    initGitRepo(apiDir)
    initGitRepo(webDir)

    const daemon = await startDaemonServer({ cowooHome: home })
    const headers = {
      Authorization: `Bearer ${daemon.token}`,
      'Content-Type': 'application/json'
    }
    const base = `http://${daemon.host}:${daemon.port}`

    try {
      const createdRes = await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'MultiGit',
          repoPaths: [parent],
          defaultWorkspaceMode: 'local'
        })
      })
      expect(createdRes.status).toBe(201)
      const { thread } = (await createdRes.json()) as { thread: { id: string } }

      writeFileSync(join(apiDir, 'index.ts'), 'export const a = 2\n', 'utf8')
      writeFileSync(join(webDir, 'extra.ts'), 'export const b = true\n', 'utf8')

      const statusRes = await fetch(`${base}/api/threads/${thread.id}/git/status`, { headers })
      expect(statusRes.status).toBe(200)
      const status = ThreadGitStatusResponseSchema.parse(await statusRes.json())
      expect(status.repos.map((r) => r.repoName)).toEqual(['services/api', 'web'])
      expect(status.totalUnstaged).toBe(2)

      const apiRepo = status.repos[0]!
      const diffRes = await fetch(
        `${base}/api/threads/${thread.id}/git/diff?${new URLSearchParams({
          repoId: apiRepo.repoId,
          path: 'index.ts',
          section: 'unstaged'
        })}`,
        { headers }
      )
      expect(diffRes.status).toBe(200)
      const diff = ThreadGitFileDiffResponseSchema.parse(await diffRes.json())
      expect(diff.patch).toContain('+export const a = 2')

      // Stage api change and commit it.
      const stageRes = await fetch(`${base}/api/threads/${thread.id}/git/stage`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ repoId: apiRepo.repoId, paths: ['index.ts'] })
      })
      expect(stageRes.status).toBe(200)
      const staged = ThreadGitStatusResponseSchema.parse(await stageRes.json())
      expect(staged.totalStaged).toBe(1)

      const commitRes = await fetch(`${base}/api/threads/${thread.id}/git/commit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ repoId: apiRepo.repoId, message: 'feat: update api index' })
      })
      expect(commitRes.status).toBe(200)
      const committed = GitCommitResponseSchema.parse(await commitRes.json())
      expect(committed.status.repos[0]?.staged).toHaveLength(0)

      // Discard untracked file in web.
      const webRepo = status.repos[1]!
      const discardRes = await fetch(`${base}/api/threads/${thread.id}/git/discard`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ repoId: webRepo.repoId, paths: ['extra.ts'] })
      })
      expect(discardRes.status).toBe(200)
      const afterDiscard = ThreadGitStatusResponseSchema.parse(await discardRes.json())
      expect(afterDiscard.totalFiles).toBe(0)
    } finally {
      await daemon.close()
    }
  }, 90_000)
})
