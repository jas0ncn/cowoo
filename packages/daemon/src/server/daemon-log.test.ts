import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DAEMON_LOG_DIRECTORY, DAEMON_LOG_WINDOW_MS, formatDiagnosticLine } from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import { createDaemonLog } from './daemon-log.js'

it('appends across restarts and replaces expired logs after six hours even while idle', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-daemon-log-'))
  const directory = join(root, DAEMON_LOG_DIRECTORY)
  const startedAt = Date.UTC(2026, 0, 1)
  const firstName = `daemon-${startedAt}.log`
  vi.useFakeTimers()
  vi.setSystemTime(startedAt)
  const first = createDaemonLog(root)
  const restarted = createDaemonLog(root)

  try {
    await first.write({ event: 'starting' })
    await first.close()
    writeFileSync(join(directory, 'notes.log'), 'Leave this alone')
    vi.advanceTimersByTime(DAEMON_LOG_WINDOW_MS - 1)
    await restarted.write({ event: 'listening', port: 3000 })

    const events = readFileSync(join(directory, firstName), 'utf8').trim().split('\n')
    expect(events).toEqual([
      `${new Date(startedAt).toISOString()} | daemon | starting`,
      `${new Date(startedAt + DAEMON_LOG_WINDOW_MS - 1).toISOString()} | daemon | listening | port=3000`
    ])
    if (process.platform !== 'win32') {
      expect(statSync(join(directory, firstName)).mode & 0o777).toBe(0o600)
    }
    vi.advanceTimersByTime(1)
    await restarted.close()
    const nextName = `daemon-${startedAt + DAEMON_LOG_WINDOW_MS}.log`
    expect(readdirSync(directory).toSorted()).toEqual([nextName, 'notes.log'])
    expect(readFileSync(join(directory, nextName), 'utf8')).toBe(
      `${new Date(startedAt + DAEMON_LOG_WINDOW_MS).toISOString()} | daemon | log_rotated\n`
    )
  } finally {
    await first.close()
    await restarted.close()
    vi.useRealTimers()
    rmSync(root, { force: true, recursive: true })
  }
})

it('keeps delimiters and newline characters inside a single field and preserves nested JSON', () => {
  const nested = { values: ['a | b', 'line\r\nbreak', '\u2028'] }
  const line = formatDiagnosticLine(
    'desktop',
    'operation',
    {
      detail: 'a | b\r\nnext',
      payload: nested,
      missing: undefined,
      ready: true
    },
    0
  )
  const fields = line.split(' | ')
  expect(fields.slice(0, 4)).toEqual([
    '1970-01-01T00:00:00.000Z',
    'desktop',
    'operation',
    'detail=a \\u007c b\\r\\nnext'
  ])
  expect(JSON.parse(fields[4]!.slice('payload='.length))).toEqual(nested)
  expect(fields.slice(5)).toEqual(['ready=true'])
  expect(line.split(/\r\n|[\n\r\u0085\u2028\u2029]/u)).toHaveLength(1)
})
