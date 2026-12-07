import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultEngineCliSettings } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { parseOpenCodeModels } from './acp/opencode-models.js'
import { refreshEngineModels } from './engine-registry.js'

it('reads OpenCode model variants as available thinking levels', () => {
  const result = parseOpenCodeModels(
    'provider/model\n{ "name": "Model", "variants": { "low": {}, "high": {} }, "limit": { "context": 128000 } }\nprovider/other\n{ "name": "Other", "variants": {} }\n'
  )

  expect(result.models).toEqual([
    {
      id: 'provider/model',
      label: 'Model',
      reasoningLevels: ['low', 'high'],
      contextWindow: 128000
    },
    { id: 'provider/other', label: 'Other' }
  ])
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
