import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  parseCodeWorkspaceFolders,
  resolveCursorWorkspacePaths,
  stripJsonc
} from './cursor-workspace-parser.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('stripJsonc', () => {
  it('preserves file:// inside strings while stripping comments and trailing commas', () => {
    const input = `{
      // note about file:///tmp/ignored
      "folders": [
        { "path": "file:///Users/dev/app" }, /* keep file:// in string */
      ],
    }`
    const parsed = JSON.parse(stripJsonc(input)) as {
      folders: Array<{ path: string }>
    }
    expect(parsed.folders[0]?.path).toBe('file:///Users/dev/app')
  })
})

describe('parseCodeWorkspaceFolders', () => {
  it('resolves relative, absolute, and file:// folder entries and dedupes', () => {
    const root = makeTempDir('cowoo-cws-')
    const absOther = join(root, 'other')
    mkdirSync(absOther, { recursive: true })
    const wsFile = join(root, 'app.code-workspace')
    writeFileSync(
      wsFile,
      `{
        "folders": [
          { "path": "./frontend" },
          { "path": "${absOther.replace(/\\/g, '/')}" },
          { "uri": "file://${join(root, 'backend').replace(/\\/g, '/')}" },
          { "path": "./frontend" },
        ],
      }`,
      'utf8'
    )

    expect(parseCodeWorkspaceFolders(wsFile)).toEqual([
      join(root, 'frontend'),
      absOther,
      join(root, 'backend')
    ])
  })

  it('filters remote URI schemes such as vscode-remote', () => {
    const root = makeTempDir('cowoo-cws-remote-')
    const wsFile = join(root, 'remote.code-workspace')
    writeFileSync(
      wsFile,
      JSON.stringify({
        folders: [
          { path: './local' },
          { uri: 'vscode-remote://ssh-remote+host/workspace' },
          { uri: 'ssh-remote://host/workspace' }
        ]
      }),
      'utf8'
    )
    expect(parseCodeWorkspaceFolders(wsFile)).toEqual([join(root, 'local')])
  })

  it('returns [] for missing, corrupt, or oversized workspace files', () => {
    const root = makeTempDir('cowoo-cws-bad-')
    expect(parseCodeWorkspaceFolders(join(root, 'missing.code-workspace'))).toEqual([])

    const corrupt = join(root, 'corrupt.code-workspace')
    writeFileSync(corrupt, '{ folders: [ not json', 'utf8')
    expect(parseCodeWorkspaceFolders(corrupt)).toEqual([])

    const oversized = join(root, 'big.code-workspace')
    writeFileSync(oversized, `{"folders":[{"path":"./x"}],"pad":"${'x'.repeat(260 * 1024)}"}`, 'utf8')
    expect(parseCodeWorkspaceFolders(oversized)).toEqual([])
  })
})

describe('resolveCursorWorkspacePaths', () => {
  it('resolves single-folder workspace.json', () => {
    const userDir = makeTempDir('cowoo-cws-user-')
    const repo = join(userDir, 'demo-repo')
    mkdirSync(repo, { recursive: true })
    const wsJson = join(userDir, 'workspaceStorage', 'ws-1', 'workspace.json')
    mkdirSync(join(userDir, 'workspaceStorage', 'ws-1'), { recursive: true })
    writeFileSync(wsJson, JSON.stringify({ folder: `file://${repo}` }), 'utf8')

    expect(resolveCursorWorkspacePaths(wsJson, userDir)).toEqual([repo])
  })

  it('resolves multi-root via workspace string and configPath object', () => {
    const userDir = makeTempDir('cowoo-cws-multi-')
    const frontend = join(userDir, 'frontend')
    const backend = join(userDir, 'backend')
    mkdirSync(frontend, { recursive: true })
    mkdirSync(backend, { recursive: true })

    const codeWs = join(userDir, 'app.code-workspace')
    writeFileSync(
      codeWs,
      `{
        // multi-root with file:// comment bait
        "folders": [
          { "path": "./frontend" },
          { "path": "./backend" },
        ],
      }`,
      'utf8'
    )

    const wsA = join(userDir, 'workspaceStorage', 'a', 'workspace.json')
    mkdirSync(join(userDir, 'workspaceStorage', 'a'), { recursive: true })
    writeFileSync(wsA, JSON.stringify({ workspace: `file://${codeWs}` }), 'utf8')
    expect(resolveCursorWorkspacePaths(wsA, userDir)).toEqual([frontend, backend])

    const wsB = join(userDir, 'workspaceStorage', 'b', 'workspace.json')
    mkdirSync(join(userDir, 'workspaceStorage', 'b'), { recursive: true })
    writeFileSync(
      wsB,
      JSON.stringify({ workspace: { configPath: `file://${codeWs}` } }),
      'utf8'
    )
    expect(resolveCursorWorkspacePaths(wsB, userDir)).toEqual([frontend, backend])
  })

  it('degrades safely when .code-workspace is deleted under Workspaces/', () => {
    const userDir = makeTempDir('cowoo-cws-del-')
    const missingWs = join(userDir, 'Workspaces', 'tmp-id', 'tmp-id.code-workspace')
    const wsJson = join(userDir, 'workspaceStorage', 'ws-x', 'workspace.json')
    mkdirSync(join(userDir, 'workspaceStorage', 'ws-x'), { recursive: true })
    writeFileSync(wsJson, JSON.stringify({ workspace: `file://${missingWs}` }), 'utf8')

    expect(resolveCursorWorkspacePaths(wsJson, userDir)).toEqual([])
  })

  it('returns [] for corrupt or oversized workspace.json', () => {
    const userDir = makeTempDir('cowoo-cws-wsjson-')
    const bad = join(userDir, 'workspaceStorage', 'bad', 'workspace.json')
    mkdirSync(join(userDir, 'workspaceStorage', 'bad'), { recursive: true })
    writeFileSync(bad, '{ folder: ', 'utf8')
    expect(resolveCursorWorkspacePaths(bad, userDir)).toEqual([])

    const huge = join(userDir, 'workspaceStorage', 'huge', 'workspace.json')
    mkdirSync(join(userDir, 'workspaceStorage', 'huge'), { recursive: true })
    writeFileSync(huge, `{"folder":"file:///tmp/x","pad":"${'y'.repeat(260 * 1024)}"}`, 'utf8')
    expect(resolveCursorWorkspacePaths(huge, userDir)).toEqual([])
  })
})
