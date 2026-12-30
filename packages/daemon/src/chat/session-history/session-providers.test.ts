import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { AntigravitySessionProvider } from './antigravity-session-provider.js'
import { ClaudeSessionProvider } from './claude-session-provider.js'
import { extractCodexTurns } from './codex-rollout-parser.js'
import { CodexSessionProvider } from './codex-session-provider.js'
import { CursorSessionProvider } from './cursor-session-provider.js'
import { deriveSessionTitle, scanJsonlRecords, sanitizeSessionText } from './safe-jsonl-reader.js'

async function readJsonlRecords(path: string) {
  const records: unknown[] = []
  return (await scanJsonlRecords(path, (record) => records.push(record))) ? records : []
}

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

describe('safe-jsonl-reader and text sanitization', () => {
  it('reads .jsonl.zst archives and ignores incomplete trailing JSON lines', async () => {
    const dir = makeTempDir('cowoo-jsonl-')
    const partialPath = join(dir, 'live.jsonl')
    writeFileSync(
      partialPath,
      '{"ok":1}\n{"ok":2}\n{"partial": "still streaming without closing brace',
      'utf8'
    )
    const partialRecords = await readJsonlRecords(partialPath)
    expect(partialRecords).toEqual([{ ok: 1 }, { ok: 2 }])

    const zstPath = join(dir, 'archived.jsonl.zst')
    writeFileSync(zstPath, zstdCompressSync(Buffer.from('{"a":1}\n{"b":2}\n', 'utf8')))
    const zstRecords = await readJsonlRecords(zstPath)
    expect(zstRecords).toEqual([{ a: 1 }, { b: 2 }])
  })

  it('preserves split UTF-8 records and resumes after oversized or malformed lines', async () => {
    const dir = makeTempDir('cowoo-jsonl-stream-')
    const value = 'a'.repeat(65534) + '🌲'
    const input = Buffer.from(
      JSON.stringify(value) + '\r\nbad\n"' + 'x'.repeat(16 * 1024 * 1024) + '"\n42'
    )
    for (const suffix of ['.jsonl', '.jsonl.zst']) {
      const path = join(dir, 'records' + suffix)
      writeFileSync(path, suffix.endsWith('.zst') ? zstdCompressSync(input) : input)
      expect(await readJsonlRecords(path)).toEqual([value, 42])
    }
    const broken = join(dir, 'broken.jsonl.zst')
    writeFileSync(broken, 'invalid')
    expect(await readJsonlRecords(broken)).toEqual([])
  })

  it('keeps absolute indices and summary metadata when a large transcript wraps the page buffer', async () => {
    const projects = makeTempDir('cowoo-window-')
    mkdirSync(join(projects, 'bucket'))
    const file = join(projects, 'bucket', 'large.jsonl')
    writeFileSync(
      file,
      Array.from({ length: 5000 }, (_, i) =>
        JSON.stringify({
          type: i === 0 ? 'user' : 'assistant',
          message: { content: 'Turn ' + i }
        })
      ).join('\n')
    )
    const provider = new ClaudeSessionProvider({ claudeProjectsDir: projects })
    const page = await provider.readTranscript('claude', 'large', { limit: 3, beforeTurn: 401 })
    expect(page?.turns.map((t) => t.index)).toEqual([398, 399, 400])
    expect(page).toMatchObject({
      totalTurns: 5000,
      hasMoreOlder: true,
      summary: { title: 'Turn 0', preview: 'Turn 4999' }
    })
  })

  it('bounds pending tool calls and marks the affected turn truncated', async () => {
    const path = join(makeTempDir('cowoo-steps-'), 'calls.jsonl')
    const call = JSON.stringify({
      type: 'response_item',
      payload: { type: 'function_call', name: 'tool' }
    })
    writeFileSync(path, (call + '\n').repeat(10000))
    const turns = await extractCodexTurns(path)
    expect(turns.last?.steps).toHaveLength(256)
    expect(turns.last?.truncated).toBe(true)
  })

  it('renders mentions before clipping session titles and previews while preserving code', () => {
    const text = '请 <mention>@产品经理</mention> 看一下 <mention>@Lead<mention>'
    const expected = '请 @产品经理 看一下 @Lead'
    expect(deriveSessionTitle(text, '', 1)).toBe(expected)
    expect(deriveSessionTitle('New thread', text, 1)).toBe(expected)
    expect(sanitizeSessionText('<user_message>' + text + '</user_message>').text).toBe(expected)
    const code = '`<mention>@Example</mention>`'
    expect(sanitizeSessionText(code).text).toBe(code)
  })

  it('strips hidden routing wrappers, base64 blobs, and derives clean fallback titles', () => {
    const cleaned = sanitizeSessionText(
      '<USER_REQUEST><botmux_routing>secret</botmux_routing><user_message>Refactor auth lock</user_message></USER_REQUEST>'
    )
    expect(cleaned.text).toBe('Refactor auth lock')

    const withBlob = sanitizeSessionText(
      `Check image data:image/png;base64,${'A'.repeat(260)} done`
    )
    expect(withBlob.text).toContain('[embedded binary omitted]')

    expect(deriveSessionTitle('', 'Investigate refresh token race condition', 1700000000000)).toBe(
      'Investigate refresh token race condition'
    )
  })
})

describe('External read-only session providers', () => {
  it('pairs separate Claude results and out-of-order Codex outputs without returning call arguments', async () => {
    const dir = makeTempDir('cowoo-tool-output-')
    mkdirSync(join(dir, 'project'))
    const file = join(dir, 'project', 'previous.jsonl')
    const records = [
      {
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 'one', name: 'Read', input: { path: 'private' } }]
        }
      },
      {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'one',
              content: [{ type: 'text', text: 'missing file' }],
              is_error: true
            }
          ]
        }
      }
    ]
    writeFileSync(file, records.map((record) => JSON.stringify(record)).join('\n') + '\n')
    const claude = new ClaudeSessionProvider({ claudeProjectsDir: dir })
    const page = await claude.readTranscript('claude', 'previous', { includeToolOutput: true })
    expect(page?.turns[0]?.steps).toEqual([
      { kind: 'tool', name: 'Read', summary: 'missing file', status: 'error' }
    ])

    const payloads = [
      { type: 'function_call', call_id: 'a', name: 'first', arguments: 'private' },
      { type: 'function_call', call_id: 'b', name: 'second' },
      { type: 'function_call_output', call_id: 'b', output: 'two' },
      { type: 'function_call_output', call_id: 'a', output: 'one' },
      { type: 'function_call', call_id: 'c', name: 'unfinished', arguments: 'private' }
    ]
    writeFileSync(
      file,
      payloads.map((payload) => JSON.stringify({ type: 'response_item', payload })).join('\n') +
        '\n'
    )
    const codex = await extractCodexTurns(file, { includeToolOutput: true })
    expect(codex.last?.steps.map((step) => step.summary)).toEqual(['one', 'two', ''])
  })

  it('reads Codex state_5.sqlite while excluding cowoo originator and decompressing .jsonl.zst', async () => {
    const root = makeTempDir('cowoo-codex-')
    const repoPath = join(root, 'my-repo')
    mkdirSync(repoPath, { recursive: true })
    const rolloutPath = join(root, 'rollout-1.jsonl.zst')
    const rolloutLines = [
      JSON.stringify({
        type: 'response_item',
        timestamp: 1700000001000,
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'Fix 401 loop' }]
        }
      }),
      JSON.stringify({
        type: 'response_item',
        timestamp: 1700000002000,
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: 'Added in-flight refresh lock.' }]
        }
      })
    ].join('\n')
    writeFileSync(rolloutPath, zstdCompressSync(Buffer.from(rolloutLines, 'utf8')))

    const db = new DatabaseSync(join(root, 'state_5.sqlite'))
    db.exec(`
      CREATE TABLE threads (
        id TEXT PRIMARY KEY, rollout_path TEXT, cwd TEXT, title TEXT, name TEXT,
        preview TEXT, first_user_message TEXT, created_at INTEGER, updated_at INTEGER,
        updated_at_ms INTEGER, originator TEXT, has_user_event INTEGER, archived INTEGER
      );
    `)
    db.prepare(`INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'ext-1',
      rolloutPath,
      repoPath,
      'Auth Refresh Fix',
      null,
      '',
      'Fix 401 loop',
      1700000000,
      1700000002,
      1700000002000,
      'codex_cli_rs',
      1,
      0
    )
    db.prepare(`INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'cowoo-1',
      rolloutPath,
      repoPath,
      'Internal',
      null,
      '',
      'hi',
      1700000000,
      1700000002,
      1700000002000,
      'cowoo',
      1,
      0
    )
    db.close()

    const provider = new CodexSessionProvider({ codexHomeDir: root })
    const list = await provider.listRawSessions()
    expect(list.map((s) => s.sessionId)).toEqual(['ext-1'])

    const transcript = await provider.readTranscript('codex', 'ext-1')
    expect(transcript?.turns).toHaveLength(2)
    expect(transcript?.turns[1]?.content).toContain('in-flight refresh lock')
  })

  it('only lists top-level Codex sessions using source metadata and spawn relations', async () => {
    const root = makeTempDir('cowoo-codex-subagents-')
    const db = new DatabaseSync(join(root, 'state_5.sqlite'))
    try {
      db.exec(`
        CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, source TEXT, thread_source TEXT);
        CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT);
        INSERT INTO thread_spawn_edges VALUES ('main', 'edge-child');
      `)
      const insert = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)')
      insert.run('main', 'Review the subagent changes', 'vscode', 'user')
      insert.run('unknown', 'Legacy session', '{invalid-json', null)
      insert.run(
        'metadata-child',
        'Review code',
        JSON.stringify({ subagent: { thread_spawn: { parent_thread_id: 'main' } } }),
        null
      )
      insert.run('nested-review', 'Review code', JSON.stringify({ subagent: 'review' }), null)
      insert.run('plain-child', 'Older subagent', 'subagent', null)
      insert.run('encoded-child', 'Older encoded subagent', JSON.stringify('subagent'), null)
      insert.run('thread-source-child', 'Modern subagent', 'vscode', 'subagent')
      insert.run('edge-child', 'Child linked by the database', null, null)
    } finally {
      db.close()
    }

    const list = await new CodexSessionProvider({ codexHomeDir: root }).listRawSessions()
    expect(list.map((session) => session.sessionId)).toEqual(['main', 'unknown'])
  })

  it('reads Antigravity summaries, skips nested subagents, and exposes brain artifacts', async () => {
    const ideRoot = makeTempDir('cowoo-agy-ide-')
    const cliRoot = makeTempDir('cowoo-agy-cli-')
    const brainDir = join(ideRoot, 'brain', 'agy-1')
    const logsDir = join(brainDir, '.system_generated', 'logs')
    mkdirSync(logsDir, { recursive: true })
    writeFileSync(join(brainDir, 'plan.md'), '# Plan\n', 'utf8')
    writeFileSync(
      join(logsDir, 'transcript.jsonl'),
      [
        JSON.stringify({
          type: 'USER_INPUT',
          created_at: '2026-12-03T10:00:00Z',
          content: 'Design API'
        }),
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          created_at: '2026-12-03T10:01:00Z',
          response: 'Here is the API design.'
        })
      ].join('\n'),
      'utf8'
    )

    const db = new DatabaseSync(join(ideRoot, 'conversation_summaries.db'))
    db.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER,
        last_modified_time TEXT, workspace_uris TEXT, nesting_depth INTEGER, parent_conversation_id TEXT
      );
    `)
    db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'agy-1',
      'API Design',
      'Design API',
      2,
      '2026-12-03T10:01:00Z',
      'file:///tmp/repo',
      0,
      ''
    )
    db.prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'agy-sub',
      'Subagent',
      'Sub',
      1,
      '2026-12-03T10:01:00Z',
      'file:///tmp/repo',
      1,
      'agy-1'
    )
    db.close()

    const provider = new AntigravitySessionProvider({ ideRootDir: ideRoot, cliRootDir: cliRoot })
    const list = await provider.listRawSessions()
    expect(list.map((s) => s.sessionId)).toEqual(['agy-1'])

    const transcript = await provider.readTranscript('antigravity-ide', 'agy-1')
    expect(transcript?.turns).toHaveLength(2)
    expect(transcript?.artifacts.map((a) => a.name)).toEqual(['plan.md'])
  })

  it('deduplicates overlapping Antigravity IDE and CLI rows preferring the root with transcript', async () => {
    const ideRoot = makeTempDir('cowoo-agy-dedupe-ide-')
    const cliRoot = makeTempDir('cowoo-agy-dedupe-cli-')
    const cliLogsDir = join(cliRoot, 'brain', 'shared-1', '.system_generated', 'logs')
    mkdirSync(cliLogsDir, { recursive: true })
    writeFileSync(
      join(cliLogsDir, 'transcript.jsonl'),
      `${JSON.stringify({ type: 'user', content: 'Hello CLI' })}\n`,
      'utf8'
    )

    const schemaSql = `
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT, step_count INTEGER,
        last_modified_time TEXT, workspace_uris TEXT, nesting_depth INTEGER, parent_conversation_id TEXT
      );
    `
    const ideDb = new DatabaseSync(join(ideRoot, 'conversation_summaries.db'))
    ideDb.exec(schemaSql)
    ideDb
      .prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        'shared-1',
        '',
        '<botmux_routing>',
        10,
        '2026-12-03T18:47:00Z',
        'file:///tmp/repo',
        0,
        ''
      )
    ideDb.close()

    const cliDb = new DatabaseSync(join(cliRoot, 'conversation_summaries.db'))
    cliDb.exec(schemaSql)
    cliDb
      .prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(
        'shared-1',
        'Real CLI Title',
        'Hello CLI',
        9,
        '2026-12-03T18:45:00Z',
        'file:///tmp/repo',
        0,
        ''
      )
    cliDb.close()

    const provider = new AntigravitySessionProvider({ ideRootDir: ideRoot, cliRootDir: cliRoot })
    const list = await provider.listRawSessions()
    expect(list).toHaveLength(1)
    expect(list[0]?.source).toBe('antigravity-cli')
    expect(list[0]?.title).toBe('Real CLI Title')
    expect(list[0]?.transcriptPath).toContain('shared-1')
  })

  it('reads Cursor composerHeaders + agent-transcripts JSONL while excluding subagents', async () => {
    const userDir = makeTempDir('cowoo-cursor-user-')
    const projectsDir = makeTempDir('cowoo-cursor-proj-')
    const repoPath = join(userDir, 'demo-repo')
    mkdirSync(join(userDir, 'globalStorage'), { recursive: true })
    mkdirSync(join(userDir, 'workspaceStorage', 'ws-1'), { recursive: true })
    mkdirSync(repoPath, { recursive: true })
    writeFileSync(
      join(userDir, 'workspaceStorage', 'ws-1', 'workspace.json'),
      JSON.stringify({ folder: `file://${repoPath}` }),
      'utf8'
    )

    const db = new DatabaseSync(join(userDir, 'globalStorage', 'state.vscdb'))
    db.exec(`
      CREATE TABLE composerHeaders (
        composerId TEXT PRIMARY KEY, workspaceId TEXT, createdAt INTEGER,
        lastUpdatedAt INTEGER, isSubagent INTEGER, value TEXT
      );
    `)
    db.prepare('INSERT INTO composerHeaders VALUES (?, ?, ?, ?, ?, ?)').run(
      'cur-1',
      'ws-1',
      1700000000000,
      1700000005000,
      0,
      JSON.stringify({ name: 'Middleware Debug' })
    )
    db.prepare('INSERT INTO composerHeaders VALUES (?, ?, ?, ?, ?, ?)').run(
      'cur-sub',
      'ws-1',
      1700000000000,
      1700000005000,
      1,
      JSON.stringify({ name: 'Child' })
    )
    db.close()

    const transcriptDir = join(projectsDir, 'slug', 'agent-transcripts', 'cur-1')
    mkdirSync(transcriptDir, { recursive: true })
    writeFileSync(
      join(transcriptDir, 'cur-1.jsonl'),
      [
        JSON.stringify({
          role: 'user',
          message: { content: [{ type: 'text', text: 'Why 401?' }] }
        }),
        JSON.stringify({
          role: 'assistant',
          message: { content: [{ type: 'text', text: 'Token expired.' }] }
        })
      ].join('\n'),
      'utf8'
    )

    const provider = new CursorSessionProvider({
      cursorUserDir: userDir,
      cursorProjectsDir: projectsDir
    })
    const list = await provider.listRawSessions()
    expect(list.map((s) => s.sessionId)).toEqual(['cur-1'])

    const transcript = await provider.readTranscript('cursor', 'cur-1')
    expect(transcript?.turns).toHaveLength(2)
    expect(transcript?.summary.title).toBe('Middleware Debug')
  })

  it('reads Claude project JSONL files and skips agent-* sidechains', async () => {
    const projectsDir = makeTempDir('cowoo-claude-')
    const bucket = join(projectsDir, '-Users-dev-repo')
    mkdirSync(bucket, { recursive: true })
    writeFileSync(
      join(bucket, 'agent-sub123.jsonl'),
      JSON.stringify({
        isSidechain: true,
        type: 'assistant',
        cwd: '/Users/dev/repo',
        message: { content: 'sub' }
      }),
      'utf8'
    )
    writeFileSync(
      join(bucket, 'claude-1.jsonl'),
      [
        JSON.stringify({
          type: 'user',
          cwd: '/Users/dev/repo',
          timestamp: '2026-12-03T12:00:00Z',
          message: { content: 'Check WAL lock' }
        }),
        JSON.stringify({
          type: 'assistant',
          cwd: '/Users/dev/repo',
          timestamp: '2026-12-03T12:01:00Z',
          message: { content: [{ type: 'text', text: 'WAL busy_timeout looks good.' }] }
        })
      ].join('\n'),
      'utf8'
    )

    const provider = new ClaudeSessionProvider({ claudeProjectsDir: projectsDir })
    const list = await provider.listRawSessions()
    expect(list.map((s) => s.sessionId)).toEqual(['claude-1'])

    const transcript = await provider.readTranscript('claude', 'claude-1')
    expect(transcript?.turns).toHaveLength(2)
    expect(transcript?.summary.cwd).toBe('/Users/dev/repo')
  })
})
