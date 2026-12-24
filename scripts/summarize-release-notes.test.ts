import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { ReleaseNotesDocumentSchema } from '../packages/shared/src/domain/release-notes-schema.ts'
import {
  buildFallbackReleaseNotes,
  normalizeReleaseNotes,
  parseCommitLog,
  parseSummaryResponse,
  RELEASE_NOTE_LOCALES,
  releaseNotesPath,
  resolveCliCommand,
  summarizeReleaseNotes,
  writeReleaseNotesFile
} from './summarize-release-notes.mjs'

const VERSION = '0.18.0'
const DEFAULT_LOCALIZED_NOTES = {
  highlights: ['Use local folder attachments in chats.'],
  fullNotes: '### Features\n\n- Use local folder attachments in chats.'
}
const commits = [
  {
    hash: '1111111111111111111111111111111111111111',
    subject: 'feat(desktop): add local folder attachments (1234567)',
    body: ''
  },
  {
    hash: '2222222222222222222222222222222222222222',
    subject: 'fix(desktop): correct dialog focus (#42)',
    body: ''
  },
  {
    hash: '3333333333333333333333333333333333333333',
    subject: 'perf(daemon): speed up workspace startup',
    body: ''
  },
  {
    hash: '4444444444444444444444444444444444444444',
    subject: 'feat(agent-engine): add another engine',
    body: ''
  },
  {
    hash: '5555555555555555555555555555555555555555',
    subject: 'feat(cli): add terminal commands',
    body: ''
  },
  {
    hash: '6666666666666666666666666666666666666666',
    subject: 'docs: update contributor guide',
    body: ''
  },
  {
    hash: '7777777777777777777777777777777777777777',
    subject: 'test(desktop): add dialog coverage',
    body: ''
  },
  {
    hash: '8888888888888888888888888888888888888888',
    subject: 'refactor(daemon): simplify internal routing',
    body: ''
  },
  {
    hash: '9999999999999999999999999999999999999999',
    subject: 'fix(docs): correct documentation typo',
    body: ''
  }
]

function createLocalizedNotes(overrides = {}) {
  return Object.fromEntries(
    RELEASE_NOTE_LOCALES.map((locale) => [
      locale,
      {
        highlights: [...DEFAULT_LOCALIZED_NOTES.highlights],
        fullNotes: DEFAULT_LOCALIZED_NOTES.fullNotes,
        ...(locale === 'en' ? overrides : {})
      }
    ])
  )
}

function createSummaryResponse(overrides = {}) {
  return JSON.stringify({
    version: VERSION,
    locales: createLocalizedNotes(overrides)
  })
}

describe('parseCommitLog', () => {
  it('parses subjects and multiline bodies from git output', () => {
    const raw =
      `${'a'.repeat(40)}\x1ffeat(desktop): add offline notes\x1fFirst line\nSecond line\x1e\n` +
      `${'b'.repeat(40)}\x1ffix: keep focus\x1f\x1e`
    expect(parseCommitLog(raw)).toEqual([
      {
        hash: 'a'.repeat(40),
        subject: 'feat(desktop): add offline notes',
        body: 'First line\nSecond line'
      },
      { hash: 'b'.repeat(40), subject: 'fix: keep focus', body: '' }
    ])
  })
})

describe('resolveCliCommand', () => {
  it('honors explicit executable overrides', () => {
    expect(resolveCliCommand('codex', { COWOO_CODEX_BIN: '/custom/codex' })).toBe('/custom/codex')
    expect(resolveCliCommand('claude', { COWOO_CLAUDE_BIN: '/custom/claude' })).toBe(
      '/custom/claude'
    )
  })

  it('resolves an executable from PATH', () => {
    const directory = mkdtempSync(join(tmpdir(), 'cowoo-cli-path-'))
    try {
      const executable = join(directory, process.platform === 'win32' ? 'codex.cmd' : 'codex')
      writeFileSync(executable, '', { mode: 0o755 })
      const env =
        process.platform === 'win32' ? { PATH: directory, PATHEXT: '.CMD' } : { PATH: directory }
      expect(resolveCliCommand('codex', env)).toBe(executable)
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('buildFallbackReleaseNotes', () => {
  it('filters internal changes and limits user-facing highlights to three', () => {
    const notes = buildFallbackReleaseNotes({ version: VERSION, commits })
    expect(ReleaseNotesDocumentSchema.safeParse(notes).success).toBe(true)
    expect(notes.locales.en.highlights).toEqual([
      'Add local folder attachments.',
      'Add another engine.',
      'Add terminal commands.'
    ])
    expect(notes.locales.en.fullNotes).toBe(
      [
        '### Features',
        '',
        '- Add local folder attachments.',
        '- Add another engine.',
        '- Add terminal commands.',
        '',
        '### Bug Fixes',
        '',
        '- Correct dialog focus.',
        '',
        '### Performance',
        '',
        '- Speed up workspace startup.'
      ].join('\n')
    )
    expect(Object.keys(notes.locales)).toEqual([...RELEASE_NOTE_LOCALES])
    for (const locale of RELEASE_NOTE_LOCALES) {
      expect(notes.locales[locale]).toEqual(notes.locales.en)
    }
  })

  it('uses a maintenance fallback when no user-facing commits exist', () => {
    const notes = buildFallbackReleaseNotes({
      version: VERSION,
      commits: commits.filter((commit) => /^(docs|test|refactor)/.test(commit.subject))
    })
    expect(notes.version).toBe(VERSION)
    expect(notes.locales.en).toEqual({
      highlights: ['Routine maintenance and reliability improvements.'],
      fullNotes: 'Routine maintenance and reliability improvements.'
    })
    expect(Object.keys(notes.locales)).toEqual([...RELEASE_NOTE_LOCALES])
  })

  it('keeps a large fallback within the full-notes size limit', () => {
    const largeHistory = Array.from({ length: 300 }, (_, index) => ({
      hash: `${index}`.padStart(40, '0'),
      subject: `feat(desktop): add user-facing improvement number ${index}`,
      body: ''
    }))
    const notes = buildFallbackReleaseNotes({ version: VERSION, commits: largeHistory })

    expect(notes.locales.en.fullNotes.length).toBeLessThanOrEqual(12_000)
    expect(notes.locales.en.fullNotes).toContain('### Features')
    expect(() => normalizeReleaseNotes(notes, VERSION)).not.toThrow()
  })
})

describe('normalizeReleaseNotes', () => {
  it('normalizes summary formatting and removes duplicate changelog headings', () => {
    expect(
      normalizeReleaseNotes(
        {
          version: `v${VERSION}`,
          locales: createLocalizedNotes({
            highlights: ['- Add local folder attachments (abcdef1)', 'Keep dialog focus.'],
            fullNotes:
              '## [v0.18.0] - 2026-12-23\n\nChanges since `v0.17.2`:\n\n### Features\n\n- Add local folder attachments.'
          })
        },
        VERSION
      )
    ).toEqual({
      version: VERSION,
      locales: createLocalizedNotes({
        highlights: ['Add local folder attachments', 'Keep dialog focus.'],
        fullNotes: '### Features\n\n- Add local folder attachments.'
      })
    })
  })

  it('rejects invalid version, missing locales, highlight count, and oversized text', () => {
    const valid = {
      version: VERSION,
      locales: createLocalizedNotes({
        highlights: ['Add local folder attachments.'],
        fullNotes: '### Features\n\n- Add local folder attachments.'
      })
    }
    expect(() => normalizeReleaseNotes({ ...valid, version: '0.17.2' }, VERSION)).toThrow('version')
    const missingLocale = { ...valid.locales }
    delete missingLocale.ja
    expect(() => normalizeReleaseNotes({ ...valid, locales: missingLocale }, VERSION)).toThrow(
      'locale ja'
    )
    expect(() =>
      normalizeReleaseNotes(
        { ...valid, locales: createLocalizedNotes({ highlights: [] }) },
        VERSION
      )
    ).toThrow('1-3')
    expect(() =>
      normalizeReleaseNotes(
        {
          ...valid,
          locales: createLocalizedNotes({
            highlights: ['One.', 'Two.', 'Three.', 'Four.']
          })
        },
        VERSION
      )
    ).toThrow('1-3')
    expect(() =>
      normalizeReleaseNotes(
        { ...valid, locales: createLocalizedNotes({ highlights: ['Same.', 'same.'] }) },
        VERSION
      )
    ).toThrow('unique')
    expect(() =>
      normalizeReleaseNotes(
        { ...valid, locales: createLocalizedNotes({ highlights: ['x'.repeat(141)] }) },
        VERSION
      )
    ).toThrow('140')
    expect(() =>
      normalizeReleaseNotes(
        { ...valid, locales: createLocalizedNotes({ fullNotes: 'x'.repeat(12_001) }) },
        VERSION
      )
    ).toThrow('12000')
  })

  it('covers every desktop locale catalog', () => {
    const localeDirectory = fileURLToPath(
      new URL('../apps/desktop/src/shared/i18n/locales/', import.meta.url)
    )
    const desktopLocales = readdirSync(localeDirectory)
      .filter((fileName) => fileName.endsWith('.json'))
      .map((fileName) => fileName.slice(0, -'.json'.length))
      .toSorted()
    expect(RELEASE_NOTE_LOCALES.toSorted()).toEqual(desktopLocales)
  })
})

describe('parseSummaryResponse', () => {
  it('accepts fenced JSON and JSON surrounded by short prose', () => {
    expect(parseSummaryResponse('```json\n{"version":"0.18.0"}\n```')).toEqual({
      version: '0.18.0'
    })
    expect(parseSummaryResponse('Result: {"version":"0.18.0"} done')).toEqual({
      version: '0.18.0'
    })
    expect(() => parseSummaryResponse('not JSON')).toThrow('valid JSON')
  })
})

describe('summarizeReleaseNotes', () => {
  it('uses a valid local-engine response and skips fallback', () => {
    const localized = createLocalizedNotes()
    localized.ja = {
      highlights: ['ローカルフォルダーを添付できます。'],
      fullNotes: '### 機能\n\n- ローカルフォルダーを添付できます。'
    }
    localized['zh-CN'] = {
      highlights: ['可以附加本地文件夹。'],
      fullNotes: '### 功能\n\n- 可以附加本地文件夹。'
    }
    const executeEngine = vi.fn(() => JSON.stringify({ version: VERSION, locales: localized }))
    const result = summarizeReleaseNotes({
      version: VERSION,
      previousTag: 'v0.17.2',
      commits,
      diffSummary: 'apps/desktop/src/chat.ts | 12 +++++',
      repoRoot: '/repo',
      engine: 'codex',
      executeEngine
    })
    expect(result).toMatchObject({
      source: 'codex',
      failures: [],
      releaseNotes: {
        version: VERSION,
        locales: localized
      }
    })
    expect(executeEngine).toHaveBeenCalledOnce()
    expect(executeEngine.mock.calls[0]?.[1]).toContain(
      'feat(desktop): add local folder attachments'
    )
    const prompt = executeEngine.mock.calls[0]?.[1] ?? ''
    expect(prompt).toContain('"zh-TW"')
    for (const locale of RELEASE_NOTE_LOCALES) {
      expect(prompt).toContain(`- ${locale}:`)
    }
    expect(prompt).toContain('<fallback_draft>\n### Features')
    expect(prompt).not.toContain('undefined')
  })

  it('tries the next engine and falls back safely when all engines fail', () => {
    const autoFallback = summarizeReleaseNotes({
      version: VERSION,
      commits,
      repoRoot: '/repo',
      executeEngine(engine: string) {
        if (engine === 'codex') throw new Error('not signed in')
        return createSummaryResponse()
      }
    })
    expect(autoFallback.source).toBe('claude')
    expect(autoFallback.failures).toEqual(['codex: not signed in'])

    const executeEngine = vi.fn(() => 'invalid')
    const fallback = summarizeReleaseNotes({
      version: VERSION,
      commits,
      repoRoot: '/repo',
      executeEngine
    })
    expect(executeEngine.mock.calls.map(([engine]) => engine)).toEqual(['codex', 'claude'])
    expect(fallback.source).toBe('fallback')
    expect(fallback.failures).toHaveLength(2)
    expect(fallback.releaseNotes).toEqual(buildFallbackReleaseNotes({ version: VERSION, commits }))
  })

  it('falls back when an engine omits a required locale', () => {
    const partial = {
      version: VERSION,
      locales: Object.fromEntries(
        RELEASE_NOTE_LOCALES.filter((locale) => locale !== 'ja').map((locale) => [
          locale,
          DEFAULT_LOCALIZED_NOTES
        ])
      )
    }
    const result = summarizeReleaseNotes({
      version: VERSION,
      commits,
      repoRoot: '/repo',
      engine: 'codex',
      executeEngine: () => JSON.stringify(partial)
    })
    expect(result.source).toBe('fallback')
    expect(result.failures.join(' ')).toContain('locale ja')
  })

  it('does not invoke an engine when summary is disabled', () => {
    const executeEngine = vi.fn()
    const result = summarizeReleaseNotes({
      version: VERSION,
      commits,
      repoRoot: '/repo',
      engine: 'off',
      executeEngine
    })
    expect(executeEngine).not.toHaveBeenCalled()
    expect(result.source).toBe('fallback')
  })

  it('stops after the first engine consumes the total timeout budget', () => {
    let now = 0
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const attempts: Array<{ engine: string; timeoutMs: number }> = []
    try {
      const result = summarizeReleaseNotes({
        version: VERSION,
        previousTag: 'v0.17.2',
        commits,
        repoRoot: '/repo',
        executeEngine(engine: string, _prompt: string, { timeoutMs }: { timeoutMs: number }) {
          attempts.push({ engine, timeoutMs })
          if (engine === 'codex') {
            now += timeoutMs
            throw new Error('timed out')
          }
          return createSummaryResponse()
        }
      })

      expect(result.source).toBe('fallback')
      expect(attempts).toEqual([{ engine: 'codex', timeoutMs: 60_000 }])
    } finally {
      nowSpy.mockRestore()
    }
  })
})

describe('writeReleaseNotesFile', () => {
  it('writes normalized notes under the versioned release-notes path', () => {
    const repoRoot = mkdtempSync(join(tmpdir(), 'cowoo-release-notes-test-'))
    try {
      const notes = {
        version: VERSION,
        locales: createLocalizedNotes({
          highlights: ['- Add local folder attachments.'],
          fullNotes: '### Features\n\n- Add local folder attachments.'
        })
      }
      const relativePath = writeReleaseNotesFile(repoRoot, VERSION, notes)
      expect(relativePath).toBe(releaseNotesPath(VERSION))
      expect(relativePath).toBe('release-notes/v0.18.0.json')
      const written = JSON.parse(readFileSync(join(repoRoot, relativePath), 'utf8'))
      expect(written.version).toBe(VERSION)
      expect(Object.keys(written.locales)).toEqual([...RELEASE_NOTE_LOCALES])
      expect(written.locales.en).toEqual({
        highlights: ['Add local folder attachments.'],
        fullNotes: '### Features\n\n- Add local folder attachments.'
      })
    } finally {
      rmSync(repoRoot, { recursive: true, force: true })
    }
  })
})

describe('bump integration', () => {
  const bumpScript = fileURLToPath(new URL('./bump-version.mjs', import.meta.url))

  it('writes and commits release notes alongside the version bump', () => {
    const repoRoot = mkdtempSync(join(tmpdir(), 'cowoo-bump-release-notes-'))
    const git = (args: string[]) =>
      execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).trim()
    try {
      const versionFiles = [
        'package.json',
        'apps/desktop/package.json',
        'packages/daemon/package.json',
        'packages/cli/package.json',
        'packages/connector/package.json',
        'packages/agent-engine/package.json',
        'packages/shared/package.json'
      ]
      for (const relativePath of versionFiles) {
        const absolutePath = join(repoRoot, relativePath)
        mkdirSync(dirname(absolutePath), { recursive: true })
        writeFileSync(
          absolutePath,
          `${JSON.stringify({ name: 'cowoo-test', version: '0.1.0' }, null, 2)}\n`,
          'utf8'
        )
      }
      git(['init', '-q'])
      git(['config', 'user.name', 'Cowoo Test'])
      git(['config', 'user.email', 'cowoo-test@example.com'])
      git(['config', 'commit.gpgsign', 'false'])
      git(['config', 'tag.gpgsign', 'false'])
      git(['add', '.'])
      git(['commit', '-qm', 'chore: initial commit'])
      git(['tag', '-a', 'v0.1.0', '-m', 'v0.1.0'])

      writeFileSync(join(repoRoot, 'feature.txt'), 'offline mode\n', 'utf8')
      git(['add', 'feature.txt'])
      git(['commit', '-qm', 'feat(desktop): add offline mode'])

      const result = spawnSync(process.execPath, [bumpScript, 'patch'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, COWOO_RELEASE_SUMMARY_ENGINE: 'off' }
      })
      expect(result.status, result.stderr).toBe(0)

      expect(JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version).toBe('0.1.1')
      const written = JSON.parse(readFileSync(join(repoRoot, 'release-notes/v0.1.1.json'), 'utf8'))
      expect(written.version).toBe('0.1.1')
      expect(Object.keys(written.locales)).toEqual([...RELEASE_NOTE_LOCALES])
      expect(written.locales.en).toEqual({
        highlights: ['Add offline mode.'],
        fullNotes: '### Features\n\n- Add offline mode.'
      })
      expect(readFileSync(join(repoRoot, 'CHANGELOG.md'), 'utf8')).toContain('## [v0.1.1]')
      expect(git(['log', '-1', '--pretty=%s'])).toBe('chore(release): v0.1.1')
      expect(git(['tag', '-l', 'v0.1.1'])).toBe('v0.1.1')
      expect(git(['status', '--porcelain'])).toBe('')
    } finally {
      rmSync(repoRoot, { recursive: true, force: true })
    }
  })
})
