import { createInstance } from 'i18next'
import { expect, it } from 'vitest'
import catalog from '../../../../shared/i18n/locales/en.json'
import {
  buildTraceSummary,
  describeToolStep,
  formatDuration,
  formatToolStepLabel,
  toolStepLineDelta
} from './step-summary-formatter'

it('uses elapsed whole seconds across minute boundaries', () => {
  expect([0, 999, 59999, 60000, 61500].map(formatDuration)).toEqual([
    '0s',
    '0s',
    '59s',
    '1m',
    '1m 1s'
  ])
})

it('reports failed memory writes from stored turns without claiming success', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: { en: { translation: catalog } } })
  const failed = {
    kind: 'tool',
    name: 'write_memory',
    toolCallId: 'm',
    status: 'error',
    startedAt: 0
  } as const
  expect(formatToolStepLabel(failed, i18n.t)).toBe('Failed to save agent memory')
  expect(buildTraceSummary([failed], false, i18n.t)).toBe('Failed to save agent memory')
  expect(buildTraceSummary([{ ...failed, status: 'ok' }, failed], false, i18n.t)).toBe(
    'Updated memory · Failed to save agent memory'
  )
})

it('splits tool labels into verb and target and counts edit lines', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: { en: { translation: catalog } } })
  const step = { kind: 'tool', toolCallId: 't', status: 'ok', startedAt: 0 } as const
  expect(describeToolStep({ ...step, name: 'shell', input: 'pnpm   test' }, i18n.t)).toEqual({
    kind: 'command',
    verb: 'Ran',
    target: 'pnpm test'
  })
  for (const input of [
    { filePath: 'src/a.ts' },
    { filepath: 'src/a.ts' },
    [{ path: 'src/a.ts' }]
  ]) {
    expect(describeToolStep({ ...step, name: 'Read', input }, i18n.t)).toMatchObject({
      kind: 'read',
      target: 'src/a.ts'
    })
  }
  const edit = {
    ...step,
    name: 'Edit',
    input: { file_path: 'a.ts', old_string: 'x\n', new_string: 'y\nz' }
  }
  expect(formatToolStepLabel(edit, i18n.t)).toBe('Edited a.ts')
  expect(toolStepLineDelta(edit)).toEqual({ added: 2, removed: 1 })
  const patch = {
    ...step,
    name: 'fileChange',
    input: [
      { path: 'src/a.ts', diff: '--- a\n+++ b\n-old\n+new\n+more' },
      { path: 'src/b.ts', diff: '+x' }
    ]
  }
  expect(formatToolStepLabel(patch, i18n.t)).toBe('Edited src/a.ts +1')
  expect(toolStepLineDelta(patch)).toEqual({ added: 3, removed: 1 })
  expect(toolStepLineDelta({ ...step, name: 'Read', input: { file_path: 'a.ts' } })).toBeNull()
})
it('shows command inputs across Codex, Claude Code, OpenCode, Pi and ACP', async () => {
  const i18n = createInstance()
  await i18n.init({ lng: 'en', resources: { en: { translation: catalog } } })
  const step = { kind: 'tool', toolCallId: 't', status: 'ok', startedAt: 0 } as const
  for (const [name, input] of [
    ['shell', 'pnpm test'],
    ['Bash', { command: 'pnpm test', description: 'Run tests' }],
    ['shell', { command: ['pnpm', 'test'] }],
    ['bash', { command: 'pnpm test', timeout: 30 }],
    ['execute', { command: 'pnpm', args: ['test'] }],
    ['run_command', { arguments: '{"cmd":"pnpm test"}' }],
    ['exec_command', { input: { commandLine: 'pnpm test' } }]
  ] as const) {
    expect(describeToolStep({ ...step, name, input }, i18n.t).target).toBe('pnpm test')
  }
  expect(
    describeToolStep({ ...step, name: 'shell', input: [{ path: 'a' }] }, i18n.t).target
  ).toBeUndefined()
})
