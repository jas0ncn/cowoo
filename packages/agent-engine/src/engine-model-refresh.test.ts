import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { parseOpenCodeApiModels, parseOpenCodeModels } from './acp/opencode-models.js'
import { refreshEngineModels } from './engine-registry.js'

it('reads OpenCode v2 plain model IDs and ignores non-model lines', () => {
  const result = parseOpenCodeModels(
    'provider/model\nprovider/other\n\nmagpie/deepseek/deepseek-flash\nprovider/model\nnot a model\n'
  )

  expect(result.models).toEqual([
    { id: 'provider/model', label: 'provider/model' },
    { id: 'provider/other', label: 'provider/other' },
    { id: 'magpie/deepseek/deepseek-flash', label: 'magpie/deepseek/deepseek-flash' }
  ])
})

it('parses OpenCode model API metadata including variants, context and labels', () => {
  const catalog = parseOpenCodeApiModels(
    JSON.stringify({
      data: [
        {
          id: 'codex/gpt-6.2-sol',
          providerID: 'magpie',
          name: 'GPT-6.2-Sol',
          limit: { context: 500000 },
          variants: [
            { id: 'off' },
            { id: 'none' },
            { id: 'low-fast' },
            { id: 'high' },
            { id: 'max' }
          ]
        },
        { id: 'deepseek-flash', providerID: 'deepseek', variants: [{ id: 'none' }, { id: 'low' }] }
      ]
    })
  )
  expect(catalog.models).toEqual([
    {
      id: 'magpie/codex/gpt-6.2-sol',
      label: 'GPT-6.2-Sol',
      contextWindow: 500000,
      reasoningLevels: ['none', 'high', 'max']
    },
    {
      id: 'deepseek/deepseek-flash',
      label: 'deepseek/deepseek-flash',
      reasoningLevels: ['none', 'low']
    }
  ])
})

it('loads OpenCode model metadata through the API with plain models fallback', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'opencode.cjs')
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const assert = require('node:assert/strict')
assert.deepEqual(process.argv.slice(2), ['api', 'GET', '/api/model'])
console.log(JSON.stringify({ data: [{ id: 'm', providerID: 'p', variants: [{ id: 'low' }, { id: 'high' }] }] }))
`
    )
    await chmod(executable, 0o755)
    const catalog = await refreshEngineModels('opencode', {
      ...createDefaultEngineCliSettings().opencode,
      executableOverride: executable
    })
    expect(catalog).toEqual({
      engine: 'opencode',
      defaultModel: null,
      models: [{ id: 'p/m', label: 'p/m', reasoningLevels: ['low', 'high'] }]
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('loads OpenCode v2 models with the plain models command', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'opencode.cjs')
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const assert = require('node:assert/strict')
assert.deepEqual(process.argv.slice(2), ['models'])
console.log('provider/model\\nprovider/other')
`
    )
    await chmod(executable, 0o755)
    const catalog = await refreshEngineModels('opencode', {
      ...createDefaultEngineCliSettings().opencode,
      executableOverride: executable
    })
    expect(catalog).toEqual({
      engine: 'opencode',
      defaultModel: null,
      models: [
        { id: 'provider/model', label: 'provider/model' },
        { id: 'provider/other', label: 'provider/other' }
      ]
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('loads Antigravity models with each model thought levels through ACP', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'agy.cjs')
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline')
let selected = 'model-a'
const config = () => ({
  configOptions: [
    { id: 'model', category: 'model', currentValue: selected, options: [
      { value: 'model-a', name: 'Model A' }, { value: 'model-b', name: 'Model B' }
    ] },
    { id: 'thought_level', category: 'thought_level', currentValue: 'high', options:
      selected === 'model-a'
        ? [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }]
        : [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }]
    }
  ]
})
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  if (!request.id) return
  let result = {}
  if (request.method === 'initialize') result = { agentCapabilities: { sessionCapabilities: { close: {} } } }
  if (request.method === 'session/new') result = { sessionId: 's', ...config() }
  if (request.method === 'session/set_config_option') { selected = request.params.value; result = config() }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n')
})
`
    )
    await chmod(executable, 0o755)
    const catalog = await refreshEngineModels('antigravity', {
      ...createDefaultEngineCliSettings().antigravity,
      executableOverride: executable
    })
    expect(catalog).toEqual({
      engine: 'antigravity',
      defaultModel: 'model-a',
      models: [
        {
          id: 'model-a',
          label: 'Model A',
          reasoningLevels: ['low', 'high'],
          defaultReasoning: 'high'
        },
        {
          id: 'model-b',
          label: 'Model B',
          reasoningLevels: ['low', 'medium', 'high']
        }
      ]
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('loads Cursor model-level effort options from the session-free ACP extension', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'cursor.cjs')
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline')
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  if (!request.id) return
  if (request.method === 'initialize') {
    if (request.params.clientCapabilities?._meta?.parameterizedModelPicker !== true) process.exit(2)
    return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {} }) + '\\n')
  }
  const result = { models: [
    { value: 'gpt-5.4', name: 'GPT-5.4', configOptions: [
      { id: 'effort', category: 'thought_level', currentValue: 'medium', options: [
        { value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }
      ] },
      { id: 'fast', category: 'mode', currentValue: 'false', options: [
        { value: 'false', name: 'Off' }, { value: 'true', name: 'On' }
      ] }
    ] },
    { value: 'auto', name: 'Auto' }
  ] }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n')
})
`
    )
    await chmod(executable, 0o755)
    const catalog = await refreshEngineModels('cursor', {
      ...createDefaultEngineCliSettings().cursor,
      executableOverride: executable
    })
    expect(catalog).toEqual({
      engine: 'cursor',
      defaultModel: null,
      models: [
        {
          id: 'gpt-5.4',
          label: 'GPT-5.4',
          reasoningLevels: ['low', 'medium', 'high'],
          defaultReasoning: 'medium'
        },
        { id: 'auto', label: 'Auto' }
      ]
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('loads the Cursor CLI model list and preserves the current model and parameterized IDs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'cursor.cjs')
  try {
    await writeFile(
      executable,
      `
const assert = require('node:assert/strict')
assert.deepEqual(process.argv.slice(2), ['--endpoint', 'https://example.test', 'models'])
assert.equal(process.env.COWOO_TEST_CURSOR, 'yes')
console.log('Available models\\r\\n\\r\\nauto - Auto (default)\\r\\n\\x1b[32mcomposer[fast=false]\\x1b[0m - Composer (current)\\r\\n\\r\\nTip: use --model to switch.')
`
    )
    const catalog = await refreshEngineModels('cursor', {
      ...createDefaultEngineCliSettings().cursor,
      executableOverride: executable,
      extraArgs: '--endpoint https://example.test',
      env: { COWOO_TEST_CURSOR: 'yes' }
    })
    expect(catalog).toEqual({
      engine: 'cursor',
      defaultModel: 'composer[fast=false]',
      models: [
        { id: 'auto', label: 'Auto' },
        { id: 'composer[fast=false]', label: 'Composer' }
      ]
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('discovers grouped DeepSeek Harness options and closes the temporary session', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'dsh.cjs')
  const log = join(directory, 'discovery.log')
  const model = '["deepseek-official","deepseek-v4-flash"]'
  try {
    await writeFile(
      executable,
      `
const { appendFileSync, readFileSync } = require('node:fs')
const readline = require('node:readline')
const assert = require('node:assert/strict')
const args = process.argv.slice(2)
assert.deepEqual(args.slice(0, -1), ['--profile', 'acp', '--extra', '--patch'])
const patch = JSON.parse(readFileSync(args.at(-1), 'utf8'))
assert.equal(patch[0].id, 'session-persistence-jsonl')
const id = ${JSON.stringify(model)}
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  appendFileSync(process.env.COWOO_TEST_LOG, request.method + '\\n')
  if (request.method === 'session/new') {
    assert.deepEqual(request.params.mcpServers, [])
    assert.equal(require('node:path').dirname(patch[0].config.root), request.params.cwd)
  }
  const result = request.method === 'initialize' ? { agentCapabilities: { sessionCapabilities: { close: {} } } }
    : request.method === 'session/new' ? { sessionId: 's', configOptions: [
      { id: 'model', category: 'model', currentValue: id, options: [
        { group: 'deepseek-official', options: [{ value: id, name: 'DeepSeek Flash' }] }
      ] }
    ] } : {}
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n')
})
`
    )
    const catalog = await refreshEngineModels('deepseek_harness', {
      ...createDefaultEngineCliSettings().deepseek_harness,
      executableOverride: executable,
      extraArgs: '--extra',
      env: { COWOO_TEST_LOG: log }
    })
    expect(catalog).toEqual({
      engine: 'deepseek_harness',
      defaultModel: model,
      models: [{ id: model, label: 'DeepSeek Flash', description: undefined }]
    })
    expect(await readFile(log, 'utf8')).toBe('initialize\nsession/new\nsession/close\n')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('loads DeepSeek Harness per-model thought levels through ACP', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'dsh.cjs')
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const { mkdtempSync, writeFileSync } = require('node:fs')
const readline = require('node:readline')
const args = process.argv.slice(2)
writeFileSync(args.at(-1), '[]')
let selected = 'model-a'
const config = () => ({
  configOptions: [
    { id: 'model', category: 'model', currentValue: selected, options: [
      { group: 'g', options: [{ value: 'model-a', name: 'Model A' }, { value: 'model-b', name: 'Model B' }] }
    ] },
    { id: 'thought_level', category: 'thought_level', currentValue: 'medium', options:
      selected === 'model-a'
        ? [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }]
        : [{ value: 'high', name: 'High' }]
    }
  ]
})
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  if (!request.id) return
  let result = {}
  if (request.method === 'initialize') result = { agentCapabilities: { sessionCapabilities: { close: {} } } }
  if (request.method === 'session/new') result = { sessionId: 's', ...config() }
  if (request.method === 'session/set_config_option') { selected = request.params.value; result = config() }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n')
})
`
    )
    await chmod(executable, 0o755)
    const catalog = await refreshEngineModels('deepseek_harness', {
      ...createDefaultEngineCliSettings().deepseek_harness,
      executableOverride: executable
    })
    expect(catalog).toEqual({
      engine: 'deepseek_harness',
      defaultModel: 'model-a',
      models: [
        {
          id: 'model-a',
          label: 'Model A',
          reasoningLevels: ['low', 'medium'],
          defaultReasoning: 'medium'
        },
        { id: 'model-b', label: 'Model B', reasoningLevels: ['high'] }
      ]
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('loads every Codex model page and its supported reasoning levels', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-models-'))
  const executable = join(directory, 'codex')
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const readline = require('node:readline')
readline.createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line)
  if (!request.id) return
  const model = (name, hidden = false) => ({ model: name, displayName: name, description: '', hidden, isDefault: name === 'first', supportedReasoningEfforts: [{ reasoningEffort: 'high' }], defaultReasoningEffort: 'high' })
  const result = request.method === 'initialize' ? {} : request.params.cursor
    ? { data: [model('second'), model('hidden', true)], nextCursor: null }
    : { data: [model('first')], nextCursor: 'next' }
  process.stdout.write(JSON.stringify({ id: request.id, result }) + '\\n')
})
`
    )
    await chmod(executable, 0o755)

    const catalog = await refreshEngineModels('codex', {
      ...createDefaultEngineCliSettings().codex,
      executableOverride: executable
    })

    expect(catalog.defaultModel).toBe('first')
    expect(catalog.models.map((model) => [model.id, model.reasoningLevels])).toEqual([
      ['first', ['high']],
      ['second', ['high']]
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
